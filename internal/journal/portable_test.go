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

func TestPortableBeyond32MiB(t *testing.T) {
	s := fixture(t)
	body := string(bytes.Repeat([]byte("x"), 32768))
	if _, err := s.DB.Exec(`INSERT INTO owner VALUES(1,'example',x'00',x'00');
 WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<1025)
 INSERT INTO entry(uid,created_s,updated_s,body,state,was_reference)
 SELECT printf('00000000-0000-0000-0000-%012d',i),i,i,CASE WHEN i=1025 THEN 'y' ELSE ? END,'NORMAL',0 FROM n`, body); err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	path := filepath.Join(root, "large.zip")
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	err = s.Export(context.Background(), f, fstest.MapFS{"assets/land.json": {Data: []byte("{}")}}, "test")
	if e := f.Close(); e != nil {
		t.Fatal(e)
	}
	if err != nil {
		t.Fatal(err)
	}
	dest := filepath.Join(root, "new")
	if err = Import(path, dest, "example", "synthetic-only", false); err != nil {
		t.Fatal(err)
	}
	db, err := database.Open(dest)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var count, matched int
	err = db.QueryRow("SELECT count(*),sum(body=CASE WHEN id=1025 THEN 'y' ELSE ? END) FROM entry", body).Scan(&count, &matched)
	if err != nil || count != 1025 || matched != count {
		t.Fatalf("%d/%d matched: %v", matched, count, err)
	}
}

func TestExportBudget(t *testing.T) {
	files, size := ExportBudget(50000, 2, 1, 123)
	if files != 150007 || files > MaxExportFiles || size != 123+maxAttachment {
		t.Fatal(files, size)
	}
	var remaining byteBudget = 4
	if _, err := remaining.Write([]byte("1234")); err != nil {
		t.Fatal(err)
	}
	if _, err := remaining.Write([]byte("5")); err != ErrArchive {
		t.Fatal("overflow accepted", err)
	}
}
