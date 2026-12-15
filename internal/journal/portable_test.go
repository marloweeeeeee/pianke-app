package journal

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"

	"github.com/marloweeeeeee/pianke-app/internal/database"
)

type brokenDownload struct{}

func (brokenDownload) Write([]byte) (int, error) { return 0, io.ErrClosedPipe }

func TestExportFailures(t *testing.T) {
	s := fixture(t)
	ctx := context.Background()
	if _, err := s.DB.Exec("INSERT INTO owner VALUES(1,'example',x'00',x'00')"); err != nil {
		t.Fatal(err)
	}
	ui := fstest.MapFS{"assets/land.json": {Data: []byte("{}")}}
	if err := s.Publish(ctx, Meta{UID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Body: "</script>", Zone: "Asia/Shanghai"}, parts(t, 2)); err != nil {
		t.Fatal(err)
	}
	if err := s.Export(ctx, brokenDownload{}, ui, "test"); !errors.Is(err, io.ErrClosedPipe) {
		t.Fatalf("interrupted writer: %v", err)
	}
	var path string
	if err := s.DB.QueryRow("SELECT path FROM media WHERE position=1").Scan(&path); err != nil {
		t.Fatal(err)
	}
	path = filepath.Join(s.Dir, path)
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	b[0] ^= 1
	if err = os.WriteFile(path, b, 0600); err != nil {
		t.Fatal(err)
	}
	for _, mode := range []string{"changed", "missing"} {
		if mode == "missing" {
			if err = os.Remove(path); err != nil {
				t.Fatal(err)
			}
		}
		var out bytes.Buffer
		if err = s.Export(ctx, &out, ui, "test"); !errors.Is(err, ErrArchive) {
			t.Fatalf("%s: %v", mode, err)
		}
		if _, err = zip.NewReader(bytes.NewReader(out.Bytes()), int64(out.Len())); err == nil {
			t.Fatal("partial download considered complete")
		}
	}
}
func TestPortableEmptyAndOwnership(t *testing.T) {
	s := fixture(t)
	if _, err := s.DB.Exec("INSERT INTO owner VALUES(1,'example',x'00',x'00')"); err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := s.Export(context.Background(), &out, fstest.MapFS{"assets/land.json": {Data: []byte("{}")}}, "test"); err != nil {
		t.Fatal(err)
	}
	parent := t.TempDir()
	path := filepath.Join(parent, "empty.zip")
	dest := filepath.Join(parent, "new")
	if err := os.WriteFile(path, out.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	if err := Import(path, dest, "different", "", true); err == nil {
		t.Fatal("accepted wrong owner")
	}
	if err := Import(path, dest, "example", "", true); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(dest); !os.IsNotExist(err) {
		t.Fatal("dry run published a volume")
	}
}

func TestRoundTrip52(t *testing.T) {
	s := fixture(t)
	if _, err := s.DB.Exec("INSERT INTO owner VALUES(1,'example',x'00',x'00')"); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	for n := range 52 {
		m := Meta{UID: fmt.Sprintf("00000000-0000-0000-0000-%012d", n), Body: fmt.Sprintf("第 %d 条\r\n%s", n, "~~~\n  留白  "), Zone: "Asia/Kathmandu"}
		if n == 51 {
			m.Ref = "00000000-0000-0000-0000-000000000000"
		}
		count := 0
		if n < 10 {
			count = 2
		}
		if err := s.Publish(ctx, m, parts(t, count)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.DB.Exec("UPDATE entry SET state='ARCHIVED' WHERE id<=5; UPDATE entry SET place='零点',lat=0,lon=0 WHERE id=2"); err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := s.Export(ctx, &out, fstest.MapFS{"assets/land.json": {Data: []byte("{}")}}, "test"); err != nil {
		t.Fatal(err)
	}
	parent := t.TempDir()
	path := filepath.Join(parent, "diary.zip")
	dest := filepath.Join(parent, "new")
	if err := os.WriteFile(path, out.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	if err := Import(path, dest, "example", "synthetic-only", false); err != nil {
		t.Fatal(err)
	}
	db, err := database.Open(dest)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var normal, archived, media, refs int
	err = db.QueryRow("SELECT sum(state='NORMAL'),sum(state='ARCHIVED'),(SELECT count(*) FROM media),count(ref_uid) FROM entry").Scan(&normal, &archived, &media, &refs)
	if err != nil || normal != 47 || archived != 5 || media != 20 || refs != 1 {
		t.Fatalf("round trip %d %d %d %d: %v", normal, archived, media, refs, err)
	}
}
