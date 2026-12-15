package journal

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"image"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/marloweeeeeee/pianke-app/internal/database"
	"github.com/marloweeeeeee/pianke-app/internal/identity"
	"golang.org/x/sys/unix"
)

// The checksums detect damage, not provenance. Never extract archive paths or
// execute the bundled reader. Only use the validated object UID for writes.
type inventory struct {
	files map[string]*zip.File
	sums  map[string]string
}

func readFile(f *zip.File, dst io.Writer, limit uint64) (string, error) {
	if f == nil || f.UncompressedSize64 > limit {
		return "", ErrArchive
	}
	src, err := f.Open()
	if err != nil {
		return "", err
	}
	defer src.Close()
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(h, dst), io.LimitReader(src, int64(limit)+1))
	if err != nil {
		return "", err
	}
	if uint64(n) != f.UncompressedSize64 {
		return "", ErrArchive
	}
	return fmt.Sprintf("%x", h.Sum(nil)), nil
}
func index(z *zip.Reader, parent string) (*inventory, error) {
	if len(z.File) > maxFiles {
		return nil, ErrArchive
	}
	inv := &inventory{map[string]*zip.File{}, map[string]string{}}
	var total uint64
	for _, f := range z.File {
		if !fs.ValidPath(f.Name) || strings.ContainsAny(f.Name, "\\\r\n:") || len(f.Name) > 240 || !f.Mode().IsRegular() || f.Method != zip.Store || f.Flags&1 != 0 || inv.files[f.Name] != nil || f.UncompressedSize64 > maxTotal-total {
			return nil, ErrArchive
		}
		total += f.UncompressedSize64
		inv.files[f.Name] = f
	}
	var stat unix.Statfs_t
	if err := unix.Statfs(parent, &stat); err != nil {
		return nil, err
	}
	if stat.Bavail*uint64(stat.Bsize) < total+(64<<20) {
		return nil, fmt.Errorf("insufficient free space")
	}
	var b bytes.Buffer
	if _, err := readFile(inv.files["SHA256SUMS"], &b, 48<<20); err != nil {
		return nil, err
	}
	delete(inv.files, "SHA256SUMS")
	for line := range strings.SplitSeq(strings.TrimSuffix(b.String(), "\n"), "\n") {
		digest, name, ok := strings.Cut(line, "  ")
		if !ok || len(digest) != 64 || inv.files[name] == nil || inv.sums[name] != "" {
			return nil, ErrArchive
		}
		inv.sums[name] = digest
	}
	if len(inv.sums) != len(inv.files) {
		return nil, ErrArchive
	}
	return inv, nil
}
func (i *inventory) take(name string, dst io.Writer, limit uint64) error {
	hash, err := readFile(i.files[name], dst, limit)
	if err != nil {
		return err
	}
	if hash != i.sums[name] {
		return ErrArchive
	}
	delete(i.files, name)
	return nil
}
func (i *inventory) decode(name string, v any) error {
	var b bytes.Buffer
	if err := i.take(name, &b, 128<<10); err != nil {
		return err
	}
	if json.Unmarshal(b.Bytes(), v) != nil {
		return ErrArchive
	}
	// Version 1 is canonical JSON. Reject duplicate, missing or unknown keys.
	raw, err := json.Marshal(v)
	if err != nil || !bytes.Equal(raw, b.Bytes()) {
		return ErrArchive
	}
	return nil
}
func (i *inventory) media(a original, dir string) error {
	p := a.Info
	if !objectID.MatchString(a.UID) || a.Path != a.path() || extensions[a.Mime] == "" || p.ID <= 0 || p.ID >= 1<<62 || a.Size <= 0 || a.Size > mediaLimit(a.Mime) || i.sums[a.Path] != a.SHA || !validMotion(p.Motion, a.Mime) || len(a.Name) == 0 || len(a.Name) > 512 {
		return ErrArchive
	}
	f, err := os.OpenFile(filepath.Join(dir, a.UID), os.O_RDWR|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer f.Close()
	if i.files[a.Path] == nil || i.files[a.Path].UncompressedSize64 != uint64(a.Size) {
		return ErrArchive
	}
	if err = i.take(a.Path, f, uint64(mediaLimit(a.Mime))); err != nil {
		return err
	}
	if _, err = f.Seek(0, 0); err != nil {
		return err
	}
	if legacyStream(a.Mime) {
		d, e := probeStream(f, a.Mime)
		if e != nil || p.Duration == nil || d != *p.Duration || p.Width != nil || p.Height != nil || movie(a.Mime) && p.Motion == nil {
			return ErrArchive
		}
	} else if a.Mime == "audio/wav" {
		d, e := voiceDuration(f, a.Size)
		if e != nil || p.Duration == nil || *p.Duration != d || p.Width != nil || p.Height != nil {
			return ErrArchive
		}
	} else {
		c, format, e := image.DecodeConfig(f)
		if e != nil || "image/"+format != a.Mime || p.Width == nil || p.Height == nil || c.Width != *p.Width || c.Height != *p.Height || tooLarge(c, format) || p.Duration != nil {
			return ErrArchive
		}
		if _, err = f.Seek(0, 0); err != nil {
			return err
		}
		if format == "heic" {
			if i.take(a.Path+".jpg", io.Discard, maxAttachment) != nil || preview(f, filepath.Join(dir, a.UID+".thumb"), format) != nil {
				return ErrArchive
			}
		} else if _, _, err = image.Decode(f); err != nil {
			return ErrArchive
		}
	}
	if err = f.Sync(); err != nil {
		return err
	}
	if _, err = f.Seek(0, 0); err != nil {
		return err
	}
	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil || n != a.Size || fmt.Sprintf("%x", h.Sum(nil)) != a.SHA {
		return ErrArchive
	}
	return nil
}
func (i *inventory) load(s Store, m *manifest) error {
	if err := i.take("打开片刻.html", io.Discard, 1<<30); err != nil {
		return err
	}
	if err := i.take("关于这份记录.txt", io.Discard, 4096); err != nil {
		return err
	}
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var count, files, text int
	for name := range i.files {
		if !strings.HasPrefix(name, "memos/") || !strings.HasSuffix(name, ".json") {
			continue
		}
		var r record
		if err = i.decode(name, &r); err != nil {
			return err
		}
		p := r.Info
		if !objectID.MatchString(r.UID) || name != "memos/"+r.UID+".json" || r.Content != "memos/"+r.UID+".txt" || r.Creator != m.Scope.User.Username || r.Pinned || r.Visibility != "PRIVATE" || p.ID <= 0 || p.ID >= 1<<62 || r.Relations == nil || len(r.Relations) > 1 || r.Files == nil || len(r.Files) > 19 || r.Created.Nanosecond() != 0 || r.Updated.Nanosecond() != 0 {
			return ErrArchive
		}
		if p.Zone != nil {
			if len(*p.Zone) > 100 || *p.Zone == "Local" || *p.Zone == "" {
				return ErrArchive
			}
			if _, err = time.LoadLocation(*p.Zone); err != nil {
				return ErrArchive
			}
		}
		var ref, place, lat, lon any
		if len(r.Relations) == 1 {
			rel := r.Relations[0]
			if rel.Type != "REFERENCE" || !objectID.MatchString(rel.Memo) {
				return ErrArchive
			}
			ref = rel.Memo
		}
		if l := r.Location; l != nil {
			if !(Place{l.Name, &l.Lat, &l.Lon}).valid() {
				return ErrArchive
			}
			place, lat, lon = l.Name, l.Lat, l.Lon
		}
		var b bytes.Buffer
		if err = i.take(r.Content, &b, 65536); err != nil {
			return err
		}
		text += b.Len()
		if text > maxText || !utf8.Valid(b.Bytes()) || sum(b.Bytes()) != p.SHA {
			return ErrArchive
		}
		r.body = b.String()
		if len(r.Files) == 0 && strings.TrimSpace(r.body) == "" {
			return ErrArchive
		}
		b.Reset()
		if err = i.take("记录/"+r.UID+".md", &b, 256<<10); err != nil || b.String() != r.markdown() {
			return ErrArchive
		}
		_, err = tx.Exec(`INSERT INTO entry(id,uid,created_s,updated_s,zone,offset_s,body,state,place,lat,lon,ref_uid,was_reference) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, p.ID, r.UID, r.Created.Unix(), r.Updated.Unix(), p.Zone, p.Offset, r.body, r.State, place, lat, lon, ref, p.Quoted)
		if err != nil {
			return err
		}
		count++
		voices, photos := 0, 0
		for pos, a := range r.Files {
			if audioType(a.Mime) {
				voices++
			} else if !movie(a.Mime) {
				photos++
			}
			q := a.Info
			if pos != q.Position || voices > 1 || photos > 9 {
				return ErrArchive
			}
			if err = i.media(a, s.Dir); err != nil {
				return err
			}
			_, err = tx.Exec(`INSERT INTO media(id,uid,entry_id,position,created_s,updated_s,filename,mime,size,sha256,path,width,height,duration_ms,orientation,motion_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, q.ID, a.UID, p.ID, pos, a.Created.Unix(), q.Updated, a.Name, a.Mime, a.Size, a.SHA, a.UID, q.Width, q.Height, q.Duration, q.Orientation, q.Motion)
			if err != nil {
				return err
			}
			files++
		}
	}
	if checkPairs(tx) != nil {
		return ErrArchive
	}
	if len(i.files) != 0 || count != m.Counts.Memos || files != m.Counts.Attachments {
		return ErrArchive
	}
	var bad int
	if err = tx.QueryRow("SELECT count(*) FROM entry e JOIN entry t ON t.uid=e.ref_uid WHERE t.was_reference=1").Scan(&bad); err != nil || bad != 0 {
		return ErrArchive
	}
	return tx.Commit()
}
func syncDir(path string) error {
	d, err := os.Open(path)
	if err != nil {
		return err
	}
	defer d.Close()
	return d.Sync()
}

// Import always rebuilds a disposable sibling volume. No existing database is opened.
// Dry runs never publish the temporary database.
func Import(path, target, name, pass string, dry bool) error {
	if name == "" || !dry && pass == "" {
		return ErrArchive
	}
	target = filepath.Clean(target)
	if _, err := os.Lstat(target); !os.IsNotExist(err) {
		return fmt.Errorf("choose a new data directory")
	}
	parent := filepath.Dir(target)
	z, err := zip.OpenReader(path)
	if err != nil {
		return err
	}
	defer z.Close()
	inv, err := index(&z.Reader, parent)
	if err != nil {
		return err
	}
	var m manifest
	if err = inv.decode("manifest.json", &m); err != nil {
		return err
	}
	if m.Format != "memos-export" || m.Version != "2.0" || m.Pianke != 1 || m.Generator.Name != "Pianke" || m.Scope.Kind != "USER" || m.Scope.User.Username != name {
		return ErrArchive
	}
	stage, err := os.MkdirTemp(parent, ".pianke-import-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	dir := filepath.Join(stage, "objects")
	if err = os.Mkdir(dir, 0700); err != nil {
		return err
	}
	db, err := database.Open(stage)
	if err != nil {
		return err
	}
	defer db.Close()
	auth := identity.Service{DB: db}
	if dry {
		pass = rand.Text()
	}
	if err = auth.Initialize(name, pass); err != nil {
		return err
	}
	s := Store{DB: db, Dir: dir}
	if err = inv.load(s, &m); err != nil {
		return err
	}
	// Re-read the committed representation through the export path.
	check, records, err := s.collect(context.Background(), m.Generator.Version)
	if err != nil {
		return err
	}
	if m.Counts != check.Counts {
		return ErrArchive
	}
	for _, r := range records {
		raw, e := json.Marshal(r)
		if e != nil || sum(raw) != inv.sums["memos/"+r.UID+".json"] || sum([]byte(r.body)) != inv.sums[r.Content] {
			return ErrArchive
		}
	}
	var integrity string
	if err = db.QueryRow("PRAGMA integrity_check").Scan(&integrity); err != nil || integrity != "ok" {
		return ErrArchive
	}
	if err = db.Close(); err != nil {
		return err
	}
	if dry {
		return nil
	}
	if err = syncDir(dir); err != nil {
		return err
	}
	if err = syncDir(stage); err != nil {
		return err
	}
	if err = unix.Renameat2(unix.AT_FDCWD, stage, unix.AT_FDCWD, target, unix.RENAME_NOREPLACE); err != nil {
		return err
	}
	return syncDir(parent)
}
