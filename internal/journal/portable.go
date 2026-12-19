package journal

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

// ZIP 2.0 + Pianke 1. Only content crosses the account boundary.
// Keep these limits symmetric with the offline reader in restore.go.
const MaxExportFiles = 200000
const maxTotal = 1 << 40
const MaxExportMedia = maxTotal - (1 << 30)
const maxReader = 32 << 30

// ExportBudget includes the extra JPEG generated for each HEIC.
func ExportBudget(entries, attachments, heic, size int64) (int64, int64) {
	return 3*entries + attachments + heic + 4, size + heic*maxAttachment
}

var ErrArchive = errors.New("invalid, incomplete or oversized Pianke archive")
var objectID = regexp.MustCompile("^[a-zA-Z0-9_-]{1,80}$")
var extensions = map[string]string{"image/webp": "webp", "image/gif": "gif", "audio/mp4": "m4a", "audio/webm": "webm", "audio/ogg": "ogg", "audio/mpeg": "mp3", "video/quicktime": "mov", "video/mp4": "mp4", "image/heic": "heic", "image/jpeg": "jpg", "image/png": "png", "audio/wav": "wav"}

type manifest struct {
	Format    string `json:"format"`
	Version   string `json:"formatVersion"`
	Pianke    int    `json:"piankeVersion"`
	Generator struct {
		Name    string `json:"name"`
		Version string `json:"version"`
	} `json:"generator"`
	Time  time.Time `json:"exportTime"`
	Scope struct {
		Kind string `json:"kind"`
		User struct {
			Username string `json:"username"`
		} `json:"user"`
	} `json:"scope"`
	Counts struct {
		Memos       int `json:"memos"`
		Attachments int `json:"attachments"`
	} `json:"counts"`
}
type relation struct {
	Type string `json:"type"`
	Memo string `json:"memo"`
}
type location struct {
	Name string  `json:"placeholder"`
	Lat  float64 `json:"latitude"`
	Lon  float64 `json:"longitude"`
}
type record struct {
	UID        string     `json:"uid"`
	Creator    string     `json:"creator"`
	Created    time.Time  `json:"createTime"`
	Updated    time.Time  `json:"updateTime"`
	State      string     `json:"state"`
	Visibility string     `json:"visibility"`
	Pinned     bool       `json:"pinned"`
	Content    string     `json:"contentPath"`
	Relations  []relation `json:"relations"`
	Files      []original `json:"attachments"`
	Location   *location  `json:"location,omitempty"`
	Info       struct {
		ID     int64   `json:"order"`
		Zone   *string `json:"zone"`
		Offset *int    `json:"offsetSeconds"`
		Quoted bool    `json:"wasReference"`
		SHA    string  `json:"bodySHA256"`
	} `json:"pianke"`
	body string
}
type original struct {
	UID     string    `json:"uid"`
	Name    string    `json:"filename"`
	Mime    string    `json:"type"`
	Size    int64     `json:"size"`
	SHA     string    `json:"sha256"`
	Created time.Time `json:"createTime"`
	Path    string    `json:"path"`
	Info    struct {
		ID          int64   `json:"order"`
		Position    int     `json:"position"`
		Updated     int64   `json:"updatedSeconds"`
		Width       *int    `json:"width"`
		Height      *int    `json:"height"`
		Duration    *int64  `json:"durationMs"`
		Orientation *int    `json:"orientation"`
		Motion      *string `json:"motion"`
	} `json:"pianke"`
}

func (a original) path() string { return "attachments/" + a.UID + "/original." + extensions[a.Mime] }
func (r *record) date() string {
	t := r.Created
	if r.Info.Offset != nil {
		t = t.In(time.FixedZone("", *r.Info.Offset))
	}
	return t.Format(time.RFC3339)
}
func (r *record) markdown() string {
	var b strings.Builder
	fmt.Fprintf(&b, "# %s\n\n", r.date())
	// A fenced literal prevents diary text from becoming active Markdown/HTML.
	fence := "~~~"
	for _, part := range strings.FieldsFunc(r.body, func(c rune) bool { return c != '~' }) {
		if len(part) >= len(fence) {
			fence = part + "~"
		}
	}
	fmt.Fprintf(&b, "%s\n%s\n%s\n", fence, r.body, fence)
	if r.State == "ARCHIVED" {
		b.WriteString("\n已归档\n")
	}
	if p := r.Location; p != nil {
		fmt.Fprintf(&b, "\n地点 %s · %g, %g\n", strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", "[", "&#91;", "\n", " ", "\r", " ").Replace(p.Name), p.Lat, p.Lon)
	}
	for _, a := range r.Files {
		label := "![照片]"
		if audioType(a.Mime) {
			label = "[录音]"
		} else if movie(a.Mime) {
			label = "[动态照片视频]"
		}
		fmt.Fprintf(&b, "\n%s(../%s)\n", label, a.Path)
	}
	if len(r.Relations) > 0 {
		fmt.Fprintf(&b, "\n[引用原文](%s.md)\n", r.Relations[0].Memo)
	} else if r.Info.Quoted {
		b.WriteString("\n原记录已删除\n")
	}
	return b.String()
}
func sum(b []byte) string { return fmt.Sprintf("%x", sha256.Sum256(b)) }

// Release SQLite before any network writes. Concurrent deletion of an unread
// original aborts the download rather than silently producing an incomplete ZIP.
func (s Store) collect(ctx context.Context, version string) (*manifest, []*record, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, nil, err
	}
	defer tx.Rollback()
	m := &manifest{Format: "memos-export", Version: "2.0", Pianke: 1, Time: time.Now().UTC().Truncate(time.Second)}
	m.Generator.Name = "Pianke"
	m.Generator.Version = version
	m.Scope.Kind = "USER"
	var size, heic int64
	err = tx.QueryRowContext(ctx, `SELECT name,(SELECT count(*) FROM entry),(SELECT count(*) FROM media),
 (SELECT coalesce(sum(size),0) FROM media),(SELECT count(*) FROM media WHERE mime='image/heic') FROM owner`).Scan(&m.Scope.User.Username, &m.Counts.Memos, &m.Counts.Attachments, &size, &heic)
	if err != nil {
		return nil, nil, err
	}
	files, mediaBytes := ExportBudget(int64(m.Counts.Memos), int64(m.Counts.Attachments), heic, size)
	if files > MaxExportFiles || mediaBytes > MaxExportMedia {
		return nil, nil, ErrArchive
	}
	byID := map[int64]*record{}
	var all []*record
	rows, err := tx.QueryContext(ctx, "SELECT id,uid,created_s,updated_s,zone,offset_s,body,state,place,lat,lon,ref_uid,was_reference FROM entry ORDER BY created_s DESC,id DESC")
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		r := &record{Creator: m.Scope.User.Username, Visibility: "PRIVATE", Relations: []relation{}, Files: []original{}}
		var created, updated int64
		var place, ref *string
		var lat, lon *float64
		if err = rows.Scan(&r.Info.ID, &r.UID, &created, &updated, &r.Info.Zone, &r.Info.Offset, &r.body, &r.State, &place, &lat, &lon, &ref, &r.Info.Quoted); err != nil {
			return nil, nil, err
		}
		if !objectID.MatchString(r.UID) || !utf8.ValidString(r.body) {
			return nil, nil, ErrArchive
		}
		if place != nil && lat != nil && lon != nil {
			r.Location = &location{*place, *lat, *lon}
		} else if place != nil || lat != nil || lon != nil {
			return nil, nil, ErrArchive
		}
		if ref != nil {
			r.Relations = append(r.Relations, relation{"REFERENCE", *ref})
		}
		r.Created = time.Unix(created, 0).UTC()
		r.Updated = time.Unix(updated, 0).UTC()
		r.Content = "memos/" + r.UID + ".txt"
		r.Info.SHA = sum([]byte(r.body))
		r.body = ""
		byID[r.Info.ID] = r
		all = append(all, r)
	}
	if err = rows.Err(); err != nil {
		return nil, nil, err
	}
	rows, err = tx.QueryContext(ctx, "SELECT id,uid,entry_id,position,created_s,updated_s,filename,mime,size,sha256,path,width,height,duration_ms,orientation,motion_json FROM media ORDER BY entry_id,position")
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var a original
		var id, created int64
		var path string
		p := &a.Info
		if err = rows.Scan(&p.ID, &a.UID, &id, &p.Position, &created, &p.Updated, &a.Name, &a.Mime, &a.Size, &a.SHA, &path, &p.Width, &p.Height, &p.Duration, &p.Orientation, &p.Motion); err != nil {
			return nil, nil, err
		}
		r := byID[id]
		if r == nil || !objectID.MatchString(a.UID) || path != a.UID || extensions[a.Mime] == "" || p.Position != len(r.Files) || !utf8.ValidString(a.Name) || !validMotion(p.Motion, a.Mime) || a.Size > mediaLimit(a.Mime) || a.Size <= 0 {
			return nil, nil, ErrArchive
		}
		a.Created = time.Unix(created, 0).UTC()
		a.Path = a.path()
		r.Files = append(r.Files, a)
	}
	if err = rows.Err(); err != nil {
		return nil, nil, err
	}
	for _, r := range all {
		if len(r.Relations) > 0 && !objectID.MatchString(r.Relations[0].Memo) {
			return nil, nil, ErrArchive
		}
	}
	var bad bool
	if err = tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM entry e LEFT JOIN entry t ON t.uid=e.ref_uid WHERE e.ref_uid IS NOT NULL AND (t.uid IS NULL OR t.was_reference=1))").Scan(&bad); err != nil {
		return nil, nil, err
	}
	if bad {
		return nil, nil, ErrArchive
	}
	return m, all, tx.Commit()
}

//go:embed reader.html
var reader []byte

const readme = "用浏览器打开「打开片刻.html」。记录目录可单独阅读，attachments 保存原件。请加密保管整份目录，勿公开分享。仅打开本人可信来源的文件。\n"

// Re-read only one body at a time. A concurrent deletion or change must
// invalidate the ZIP, never mix two versions or hold SQLite during download.
func (s Store) readBody(ctx context.Context, r *record) error {
	if err := s.DB.QueryRowContext(ctx, "SELECT body FROM entry WHERE id=? AND uid=?", r.Info.ID, r.UID).Scan(&r.body); err != nil {
		return err
	}
	if sum([]byte(r.body)) != r.Info.SHA {
		return ErrArchive
	}
	return nil
}

type byteBudget int64

func (b *byteBudget) Write(p []byte) (int, error) {
	if int64(len(p)) > int64(*b) {
		return 0, ErrArchive
	}
	*b -= byteBudget(len(p))
	return len(p), nil
}

type archiveWriter struct {
	remaining byteBudget
	modified  time.Time
	z         *zip.Writer
	sums      strings.Builder
}

func (w *archiveWriter) add(name string, src io.Reader, size int64, expected string) error {
	if size > int64(w.remaining) {
		return ErrArchive
	}
	w.remaining -= byteBudget(size)
	dst, err := w.z.CreateHeader(&zip.FileHeader{Name: name, Modified: w.modified, Method: zip.Store})
	if err != nil {
		return err
	}
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(dst, h), io.LimitReader(src, size+1))
	if err != nil {
		return err
	}
	digest := fmt.Sprintf("%x", h.Sum(nil))
	if n != size || expected != "" && digest != expected {
		return ErrArchive
	}
	fmt.Fprintf(&w.sums, "%s  %s\n", digest, name)
	return nil
}
func (w *archiveWriter) text(name string, b []byte) error {
	return w.add(name, bytes.NewReader(b), int64(len(b)), "")
}
func (w *archiveWriter) json(name string, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return w.text(name, b)
}
func (s Store) Export(ctx context.Context, out io.Writer, ui fs.FS, version string) error {
	m, all, err := s.collect(ctx, version)
	if err != nil {
		return err
	}
	land, err := fs.ReadFile(ui, "assets/land.json")
	if err != nil {
		return err
	}
	w := archiveWriter{remaining: maxTotal, z: zip.NewWriter(out), modified: m.Time}
	if err = w.json("manifest.json", m); err != nil {
		return err
	}
	if err = w.text("关于这份记录.txt", []byte(readme)); err != nil {
		return err
	}
	for _, r := range all {
		if err = s.readBody(ctx, r); err != nil {
			return err
		}
		if err = w.json("memos/"+r.UID+".json", r); err != nil {
			return err
		}
		if err = w.text(r.Content, []byte(r.body)); err != nil {
			return err
		}
		if err = w.text("记录/"+r.UID+".md", []byte(r.markdown())); err != nil {
			return err
		}
		r.body = ""
		for _, a := range r.Files {
			path := filepath.Join(s.Dir, a.UID)
			st, e := os.Lstat(path)
			if e != nil || !st.Mode().IsRegular() || st.Size() != a.Size {
				return ErrArchive
			}
			f, e := os.Open(path)
			if e != nil {
				return e
			}
			e = w.add(a.Path, f, a.Size, a.SHA)
			if e == nil && a.Mime == "image/heic" {
				var view bytes.Buffer
				if _, e = f.Seek(0, 0); e == nil {
					e = HEICView(f, &view, false)
				}
				if view.Len() > maxAttachment {
					e = ErrArchive
				}
				if e == nil {
					e = w.text(a.Path+".jpg", view.Bytes())
				}
			}
			f.Close()
			if e != nil {
				return e
			}
		}
	}
	// Stream one escaped record at a time, including literal </script> text.
	dest, err := w.z.CreateHeader(&zip.FileHeader{Name: "打开片刻.html", Modified: w.modified, Method: zip.Store})
	if err != nil {
		return err
	}
	h := sha256.New()
	readerBudget := byteBudget(maxReader)
	dst := io.MultiWriter(&readerBudget, &w.remaining, dest, h)
	head, tail, ok := bytes.Cut(reader, []byte("/*DATA*/"))
	if !ok {
		return ErrArchive
	}
	if _, err = dst.Write(head); err != nil {
		return err
	}
	if _, err = fmt.Fprintf(dst, "const land=%s;const records=[", land); err != nil {
		return err
	}
	enc := json.NewEncoder(dst)
	for _, r := range all {
		if err = s.readBody(ctx, r); err != nil {
			return err
		}
		if err = enc.Encode(struct {
			*record
			Text string
			Date string
		}{r, r.displayText(), r.date()}); err != nil {
			return err
		}
		r.body = ""
		if _, err = io.WriteString(dst, ","); err != nil {
			return err
		}
	}
	if _, err = io.WriteString(dst, "];"); err != nil {
		return err
	}
	if _, err = dst.Write(tail); err != nil {
		return err
	}
	fmt.Fprintf(&w.sums, "%x  打开片刻.html\n", h.Sum(nil))
	if err = w.text("SHA256SUMS", []byte(w.sums.String())); err != nil {
		return err
	}
	return w.z.Close()
}
