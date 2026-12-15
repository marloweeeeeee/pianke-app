package journal

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"github.com/marloweeeeeee/pianke-app/internal/database"
	"image"
	"image/png"
	"mime/multipart"
	"os"
	"testing"
)

func fixture(t testing.TB) Store {
	t.Helper()
	db, err := database.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return Store{db, t.TempDir()}
}
func parts(t *testing.T, count int) *multipart.Reader {
	t.Helper()
	var b bytes.Buffer
	w := multipart.NewWriter(&b)
	for i := 0; i < count; i++ {
		p, err := w.CreateFormFile("photo", "image.png")
		if err != nil {
			t.Fatal(err)
		}
		if err = png.Encode(p, image.NewGray(image.Rect(0, 0, 3+i, 4))); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return multipart.NewReader(&b, w.Boundary())
}
func TestW07Publish(t *testing.T) {
	s := fixture(t)
	ctx := context.Background()
	m := Meta{UID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Body: "文字", Zone: "Asia/Shanghai"}
	if err := s.Publish(ctx, m, parts(t, 2)); err != nil {
		t.Fatal(err)
	}
	if err := s.Publish(ctx, m, parts(t, 2)); err != nil {
		t.Fatal(err)
	}
	m.Body = "修改"
	if !errors.Is(s.Publish(ctx, m, parts(t, 2)), Conflict) {
		t.Fatal("expected immutable entry")
	}
	var count, offset int
	if err := s.DB.QueryRow("select count(*),max(offset_s) from entry").Scan(&count, &offset); err != nil || count != 1 || offset != 28800 {
		t.Fatal(err, count, offset)
	}
	if files, err := os.ReadDir(s.Dir); err != nil || len(files) != 4 {
		t.Fatal(err, len(files))
	}
}
func TestM10Atomic(t *testing.T) {
	s := fixture(t)
	if _, err := s.DB.Exec("CREATE TRIGGER fail_second BEFORE INSERT ON media WHEN NEW.position=1 BEGIN SELECT RAISE(ABORT,'fixture'); END"); err != nil {
		t.Fatal(err)
	}
	if s.Publish(context.Background(), Meta{UID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}, parts(t, 2)) == nil {
		t.Fatal("expected failure")
	}
	for _, table := range []string{"entry", "media"} {
		var count int
		if err := s.DB.QueryRow("SELECT count(*) FROM " + table).Scan(&count); err != nil || count != 0 {
			t.Fatal(err, count)
		}
	}
	if files, err := os.ReadDir(s.Dir); err != nil || len(files) > 0 {
		t.Fatal(err, len(files))
	}
}
func TestR02Cursor(t *testing.T) {
	s := fixture(t)
	for i := 0; i < 35; i++ {
		if _, err := s.DB.Exec("insert into entry(uid,body,state,created_s,updated_s,was_reference) values(?,?,'NORMAL',1,1,0)", fmt.Sprint(i), "中文 100%"); err != nil {
			t.Fatal(err)
		}
	}
	p, err := s.List(context.Background(), "中文 %", "")
	if err != nil || len(p.Entries) != 30 || p.Entries[29].UID != "5" {
		t.Fatal(err, p.Next)
	}
	q, err := s.List(context.Background(), "中文 %", p.Next)
	if err != nil || len(q.Entries) != 5 || q.Next != "" || q.Entries[0].UID != "4" {
		t.Fatal(err, q.Next)
	}
}

func TestManageAndAlbum(t *testing.T) {
	s := fixture(t)
	ctx := context.Background()
	m := Meta{UID: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", Body: "原文"}
	if err := s.Publish(ctx, m, parts(t, 2)); err != nil {
		t.Fatal(err)
	}
	feed, err := s.List(ctx, "", "")
	if err != nil || len(feed.Entries) != 1 {
		t.Fatal(err)
	}
	album, err := s.Album(ctx, "")
	if err != nil || len(album.Items) != 2 || album.Items[0].UID != feed.Entries[0].Photos[1] {
		t.Fatal("album must use upload order descending")
	}
	if err = s.Manage(ctx, m.UID, "edit"); !errors.Is(err, Invalid) {
		t.Fatal("accepted edit")
	}
	if err = s.Manage(ctx, m.UID, "archive"); err != nil {
		t.Fatal(err)
	}
	archived, err := s.Browse(ctx, "原文", "", true)
	if err != nil || len(archived.Entries) != 1 || archived.Entries[0].Created != feed.Entries[0].Created {
		t.Fatal(err)
	}
	if err = s.Manage(ctx, m.UID, "restore"); err != nil {
		t.Fatal(err)
	}
	if err = s.Manage(ctx, m.UID, "delete"); err != nil {
		t.Fatal(err)
	}
	if files, err := os.ReadDir(s.Dir); err != nil || len(files) > 0 {
		t.Fatal(err, len(files))
	}
	album, err = s.Album(ctx, "")
	if err != nil || len(album.Items) != 0 {
		t.Fatal(err)
	}
}

// The first PNG has a valid header but no pixels. The next file can already
// be on disk when decoding fails. No attachment or thumbnail may survive.
func TestPipelinedPhotoRollback(t *testing.T) {
	s := fixture(t)
	var b, valid bytes.Buffer
	if err := png.Encode(&valid, image.NewGray(image.Rect(0, 0, 2, 3))); err != nil {
		t.Fatal(err)
	}
	w := multipart.NewWriter(&b)
	for _, data := range [][]byte{valid.Bytes()[:33], valid.Bytes()} {
		part, err := w.CreateFormFile("photo", "pic.png")
		if err != nil {
			t.Fatal(err)
		}
		if _, err = part.Write(data); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	err := s.Publish(context.Background(), Meta{UID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}, multipart.NewReader(&b, w.Boundary()))
	var photo *PhotoError
	if !errors.As(err, &photo) || photo.Index != 1 || photo.Reason != "decode" {
		t.Fatalf("unexpected error %#v", err)
	}
	if files, e := os.ReadDir(s.Dir); e != nil || len(files) != 0 {
		t.Fatalf("files %v, err %v", files, e)
	}
}
