// Package journal owns immutable entries. Files are private and immutable;
// only a committed media row makes a file addressable.
package journal

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"mime/multipart"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	_ "time/tzdata"
	"unicode/utf8"
)

type Store struct {
	DB  *sql.DB
	Dir string
}
type attachment struct {
	Duration           int64
	UID                string `json:"uid"`
	Name, Digest, Mime string `json:"-"`
	Width, Height      int    `json:"-"`
	Size               int64  `json:"-"`
}
type Entry struct {
	Place      *Place   `json:"place,omitempty"`
	Videos     []string `json:"videos,omitempty"`
	Audio      string   `json:"audio,omitempty"`
	Duration   int64    `json:"duration,omitempty"`
	Referenced bool     `json:"referenced"`
	Original   *Entry   `json:"original,omitempty"`
	UID        string   `json:"uid"`
	Body       string   `json:"body"`
	Created    int64    `json:"created"`
	Photos     []string `json:"photos"`
}
type Meta struct {
	Place *Place `json:"place"`
	Ref   string `json:"ref"`
	UID   string `json:"uid"`
	Body  string `json:"body"`
	Zone  string `json:"zone"`
}

var Invalid = errors.New("invalid entry")
var Conflict = errors.New("uid conflict")
var validUID = regexp.MustCompile("^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$")

// PhotoError uses the one-based multipart order, never private names or paths.
type PhotoError struct {
	Index  int
	Reason string
}

func (e *PhotoError) Error() string { return "invalid photo: " + e.Reason }
func (e *PhotoError) Unwrap() error { return Invalid }

const maxAttachment = 12 << 20

func (s Store) saveAttachment(part *multipart.Part, index int) (attachment, error) {
	p := attachment{Name: part.FileName()}
	invalid := func(reason string) error {
		if part.FormName() == "audio" {
			return Invalid
		}
		return &PhotoError{index, reason}
	}
	if p.Name == "" || len(p.Name) > 512 || !utf8.ValidString(p.Name) {
		return p, invalid("name")
	}
	f, err := os.CreateTemp(s.Dir, ".upload-")
	if err != nil {
		return p, err
	}
	defer os.Remove(f.Name())
	defer f.Close()
	h := sha256.New()
	p.Size, err = io.Copy(io.MultiWriter(f, h), io.LimitReader(part, maxAttachment+1))
	if err != nil {
		return p, err
	}
	if p.Size > maxAttachment {
		return p, invalid("bytes")
	}
	if _, err = f.Seek(0, 0); err != nil {
		return p, err
	}
	p.UID = rand.Text()

	if part.FormName() == "audio" {
		p.Duration, err = voiceDuration(f, p.Size)
		if err != nil {
			return p, err
		}
		p.Mime = "audio/wav"
	} else {
		cfg, format, err := image.DecodeConfig(f)
		if err != nil || (format != "jpeg" && format != "png" && format != "heic") {
			return p, invalid("format")
		}
		if tooLarge(cfg, format) {
			return p, invalid("pixels")
		}
		p.Width, p.Height, p.Mime = cfg.Width, cfg.Height, "image/"+format
	}
	p.Digest = hex.EncodeToString(h.Sum(nil))
	if err = f.Sync(); err != nil {
		return p, err
	}
	if err = f.Close(); err != nil {
		return p, err
	}
	err = os.Rename(f.Name(), filepath.Join(s.Dir, p.UID))
	return p, err
}
func (s Store) Publish(ctx context.Context, m Meta, reader *multipart.Reader) error {
	return s.PublishWithStaging(ctx, m, reader, nil, "", nil)
}
func (s Store) PublishWithStaging(ctx context.Context, m Meta, reader *multipart.Reader, stage *Staging, owner string, guard func(*sql.Tx) error) error {
	if !validUID.MatchString(m.UID) || len(m.Body) > 65536 || len(m.Zone) > 100 {
		return Invalid
	}
	var zone, offset any
	var loc *time.Location
	if m.Zone != "" {
		var err error
		loc, err = time.LoadLocation(m.Zone)
		if err != nil || m.Zone == "Local" {
			return Invalid
		}
		zone = m.Zone
	}
	var name, lat, lon any
	if m.Place != nil {
		if !m.Place.valid() {
			return Invalid
		}
		name, lat, lon = m.Place.Name, *m.Place.Lat, *m.Place.Lon
	}
	var files []attachment
	// Receive the next part while one previous photo is validated and scaled.
	// Join before cleanup, before starting another decode and before commit.
	var pending chan error
	join := func() error {
		if pending == nil {
			return nil
		}
		err := <-pending
		pending = nil
		return err
	}
	var total int64
	hasAudio := false
	defer func() {
		join()
		for _, p := range files {
			os.Remove(filepath.Join(s.Dir, p.UID))
			os.Remove(filepath.Join(s.Dir, p.UID+".thumb"))
		}
	}()
	for {
		part, err := reader.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			return fmt.Errorf("%w: %w", Invalid, err)
		}
		if hasAudio {
			return Invalid
		}
		hasAudio = part.FormName() == "audio"
		if !hasAudio && len(files) >= 9 {
			return Invalid
		}
		var p attachment
		switch part.FormName() {
		case "staged":
			if stage == nil {
				return Invalid
			}
			ticket, e := io.ReadAll(io.LimitReader(part, 64))
			if e != nil || len(ticket) != 26 {
				return Invalid
			}
			p, err = stage.claim(s.Dir, owner, string(ticket))
		case "audio", "photo":
			p, err = s.saveAttachment(part, len(files)+1)
		default:
			return Invalid
		}
		if err != nil {
			return err
		}
		files = append(files, p)
		if err = join(); err != nil {
			return err
		}
		total += p.Size
		if total > 63<<20 {
			return Invalid
		}
		if part.FormName() == "photo" {
			pending = make(chan error, 1)
			go func(done chan error, index int) { done <- thumbnail(s.Dir, p, index) }(pending, len(files))
		}
	}
	if err := join(); err != nil {
		return err
	}
	if len(files) == 0 && strings.TrimSpace(m.Body) == "" {
		return Invalid
	}
	if len(files) > 0 {
		dir, err := os.Open(s.Dir)
		if err != nil {
			return err
		}
		err = dir.Sync()
		dir.Close()
		if err != nil {
			return err
		}
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if guard != nil {
		if err := guard(tx); err != nil {
			return err
		}
	}
	var old, ref string
	var referenced, samePlace bool
	err = tx.QueryRow("SELECT body,coalesce(ref_uid,''),was_reference,place IS ? AND lat IS ? AND lon IS ? FROM entry WHERE uid=?", name, lat, lon, m.UID).Scan(&old, &ref, &referenced, &samePlace)
	if err == nil {
		if !samePlace || old != m.Body || ref != m.Ref || referenced != (m.Ref != "") {
			return Conflict
		}
		rows, e := tx.Query("SELECT sha256 FROM media JOIN entry ON entry.id=media.entry_id WHERE entry.uid=? ORDER BY position", m.UID)
		if e != nil {
			return e
		}
		defer rows.Close()
		i := 0
		for rows.Next() {
			var digest string
			if e = rows.Scan(&digest); e != nil {
				return e
			}
			if i >= len(files) || files[i].Digest != digest {
				return Conflict
			}
			i++
		}
		if e = rows.Err(); e != nil {
			return e
		}
		if i != len(files) {
			return Conflict
		}
		return nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	now := time.Now()
	if loc != nil {
		_, offset = now.In(loc).Zone()
	}
	if m.Ref != "" {
		var ok bool
		if err = tx.QueryRow("SELECT EXISTS(SELECT 1 FROM entry WHERE uid=? AND state='NORMAL' AND was_reference=0)", m.Ref).Scan(&ok); err != nil {
			return err
		}
		if !ok {
			return Conflict
		}
	}
	result, err := tx.Exec("INSERT INTO entry(uid,body,created_s,updated_s,zone,offset_s,state,was_reference,ref_uid,place,lat,lon) VALUES(?,?,?,?,?,?,'NORMAL',?,nullif(?,''),?,?,?)", m.UID, m.Body, now.Unix(), now.Unix(), zone, offset, m.Ref != "", m.Ref, name, lat, lon)
	if err != nil {
		return err
	}
	id, err := result.LastInsertId()
	if err != nil {
		return err
	}
	for i, p := range files {
		_, err = tx.Exec("INSERT INTO media(uid,entry_id,position,created_s,updated_s,filename,mime,size,sha256,path,width,height,duration_ms) VALUES(?,?,?,?,?,?,?,?,?,?,nullif(?,0),nullif(?,0),nullif(?,0))", p.UID, id, i, now.Unix(), now.Unix(), p.Name, p.Mime, p.Size, p.Digest, p.UID, p.Width, p.Height, p.Duration)
		if err != nil {
			return err
		}
	}
	// A failed commit may have an ambiguous outcome. Never remove a possibly referenced file.
	files = nil
	return tx.Commit()
}

type Page struct {
	Entries []Entry `json:"entries"`
	Next    string  `json:"next"`
}

func (s Store) List(ctx context.Context, q, before string) (Page, error) {
	return s.Browse(ctx, q, before, false)
}
func encodeCursor(t, id int64) string { return fmt.Sprintf("%d.%d", t, id) }
func cursor(before string) (int64, int64, error) {
	var t, id int64
	if _, err := fmt.Sscanf(before, "%d.%d", &t, &id); err != nil || before != encodeCursor(t, id) {
		return 0, 0, Invalid
	}
	return t, id, nil
}
func (s Store) Browse(ctx context.Context, q, before string, archived bool) (Page, error) {
	return s.Search(ctx, q, before, archived, "", "")
}
func (s Store) Search(ctx context.Context, q, before string, archived bool, date, zone string) (Page, error) {
	return s.Filter(ctx, q, before, archived, date, zone, nil)
}
func (s Store) Filter(ctx context.Context, q, before string, archived bool, date, zone string, place *Place) (Page, error) {
	return s.Find(ctx, Criteria{Query: q, Before: before, Archived: archived, Date: date, Zone: zone, Place: place})
}

// Criteria combines literal filters. Dates are inclusive civil days in the viewer's zone.
type Criteria struct {
	Anchors                                                    []string
	Query, Before, Date, Zone, From, Until, Location, EntryUID string
	Archived, Photos, Audio                                    bool
	Place                                                      *Place
}

func (s Store) Find(ctx context.Context, c Criteria) (Page, error) {
	q, before, archived, date, zone, place := c.Query, c.Before, c.Archived, c.Date, c.Zone, c.Place
	page := Page{Entries: []Entry{}}
	where := "state='NORMAL'"
	if archived {
		where = "state='ARCHIVED'"
	}
	args := []any{}
	// Match the exact groups behind the tapped pin before applying the normal cursor.
	if c.Anchors != nil {
		if len(c.Anchors) == 0 || place != nil || archived {
			return page, Invalid
		}
		for _, uid := range c.Anchors {
			if !objectID.MatchString(uid) {
				return page, Invalid
			}
		}
		ids, err := json.Marshal(c.Anchors)
		if err != nil {
			return page, err
		}
		where += ` AND (place,lat,lon) IN (
 SELECT e.place,e.lat,e.lon FROM json_each(?) a JOIN entry e ON e.uid=a.value
 WHERE e.state='NORMAL' AND e.place IS NOT NULL)`
		args = append(args, string(ids))
	}
	if place != nil {
		if !place.valid() {
			return page, Invalid
		}
		where += " AND place=? AND lat=? AND lon=?"
		args = append(args, place.Name, *place.Lat, *place.Lon)
	}
	if date != "" {
		if c.From != "" || c.Until != "" {
			return page, Invalid
		}
		c.From, c.Until = date, date
	}
	if c.From != "" && c.Until != "" && c.From > c.Until {
		return page, Invalid
	}
	if c.From != "" {
		start, _, err := bounds(c.From, zone)
		if err != nil {
			return page, err
		}
		where += " AND created_s>=?"
		args = append(args, start)
	}
	if c.Until != "" {
		_, end, err := bounds(c.Until, zone)
		if err != nil {
			return page, err
		}
		where += " AND created_s<?"
		args = append(args, end)
	}
	if c.EntryUID != "" {
		if !objectID.MatchString(c.EntryUID) {
			return page, Invalid
		}
		if !validUID.MatchString(c.EntryUID) {
			var exists bool
			if err := s.DB.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM entry WHERE uid=?)", c.EntryUID).Scan(&exists); err != nil || !exists {
				return page, Invalid
			}
		}
		where += " AND uid=?"
		args = append(args, c.EntryUID)
	}
	if name := strings.TrimSpace(c.Location); name != "" {
		if utf8.RuneCountInString(name) > 80 {
			return page, Invalid
		}
		where += " AND instr(lower(place),lower(?))>0"
		args = append(args, name)
	}
	if c.Photos {
		where += " AND EXISTS (SELECT 1 FROM media m WHERE m.entry_id=entry.id AND m.mime LIKE 'image/%')"
	}
	if c.Audio {
		where += " AND EXISTS (SELECT 1 FROM media m WHERE m.entry_id=entry.id AND m.mime LIKE 'audio/%')"
	}
	if len(q) > 512 {
		return page, Invalid
	}
	seen := map[string]bool{}
	for _, term := range strings.Fields(q) {
		if seen[term] {
			continue
		}
		seen[term] = true
		where += " AND instr(lower(body),lower(?))>0"
		args = append(args, term)
	}
	if before != "" {
		t, id, err := cursor(before)
		if err != nil {
			return page, err
		}
		where += " AND (created_s,id)<(?,?)"
		args = append(args, t, id)
	}
	rows, err := s.DB.QueryContext(ctx, `
 WITH recent AS (
   SELECT id,created_s,ref_uid FROM entry
   WHERE `+where+` ORDER BY created_s DESC,id DESC LIMIT 31
 ), targets AS (
   SELECT id AS parent,created_s AS stamp,id AS target,0 AS quoted FROM recent
   UNION ALL
   SELECT r.id,r.created_s,src.id,1 FROM recent r JOIN entry src ON src.uid=r.ref_uid
 )
 SELECT t.parent,t.quoted,e.uid,e.body,e.created_s,e.was_reference,
        coalesce(e.place,''),e.lat,e.lon,coalesce(m.uid,''),coalesce(m.duration_ms,0),coalesce(m.mime,''),coalesce(m.filename,'')
 FROM targets t JOIN entry e ON e.id=t.target
 LEFT JOIN media m ON m.entry_id=e.id
 ORDER BY t.stamp DESC,t.parent DESC,t.quoted,m.position`, args...)
	if err != nil {
		return page, err
	}
	defer rows.Close()
	// Page by parent. Joining two media sets side by side would multiply rows.
	var last int64
	names := map[string]map[string]string{}
	for rows.Next() {
		var e Entry
		var id, duration int64
		var quoted bool
		var media, mime, filename string
		var place Place
		if err = rows.Scan(&id, &quoted, &e.UID, &e.Body, &e.Created, &e.Referenced, &place.Name, &place.Lat, &place.Lon, &media, &duration, &mime, &filename); err != nil {
			return page, err
		}
		if place.Lat != nil {
			e.Place = &place
		}
		e.Photos = []string{}
		if id != last {
			if len(page.Entries) == 30 {
				page.Next = encodeCursor(page.Entries[29].Created, last)
				break
			}
			last = id
			page.Entries = append(page.Entries, e)
		}
		item := &page.Entries[len(page.Entries)-1]
		if quoted {
			if item.Original == nil {
				item.Original = &e
			}
			item = item.Original
		}
		if movie(mime) {
			item.Videos = append(item.Videos, media)
		} else if duration > 0 {
			item.Audio = media
			item.Duration = duration
		} else if media != "" {
			item.Photos = append(item.Photos, media)
			if names[item.UID] == nil {
				names[item.UID] = map[string]string{}
			}
			names[item.UID][media] = filename
		}
	}
	for i := range page.Entries {
		item := &page.Entries[i]
		item.Body = displayBody(item.Body, names[item.UID])
		if orig := item.Original; orig != nil {
			orig.Body = displayBody(orig.Body, names[orig.UID])
		}
	}
	return page, rows.Err()
}
