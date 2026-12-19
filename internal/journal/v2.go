package journal

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"github.com/disintegration/imaging"
	"github.com/marloweeeeeee/pianke-app/internal/database"
	"github.com/marloweeeeeee/pianke-app/internal/identity"
	"golang.org/x/crypto/bcrypt"
	"golang.org/x/sys/unix"
)

type V2Options struct {
	Source, Root, Prefix, Target, Name, Password, RP string
	Dry                                              bool
}
type V2Report struct {
	KeysImported                                                                                            int
	Entries, Archived, Places, References, Attachments, Photos, Audio, Videos, Unbound, OrderTies, Passkeys int
	Bytes                                                                                                   int64
	Verified, Published                                                                                     bool
}

var inconsistent = errors.New("inconsistent V2 snapshot")

func checkDB(db *sql.DB) error {
	var result string
	if db.QueryRow("PRAGMA integrity_check").Scan(&result) != nil || result != "ok" {
		return inconsistent
	}
	var n int
	if db.QueryRow("SELECT count(*) FROM pragma_foreign_key_check").Scan(&n) != nil || n != 0 {
		return inconsistent
	}
	return nil
}

// ImportV2 accepts a frozen SQLite copy only. Never open a live WAL, attach
// the source to the destination connection, or expose a partially built volume.
func ImportV2(o V2Options) (report V2Report, err error) {
	src, e := filepath.Abs(o.Source)
	if e != nil {
		return report, e
	}
	info, e := os.Lstat(src)
	if e != nil || !info.Mode().IsRegular() {
		return report, errors.New("expected regular V2 snapshot")
	}
	for _, ext := range []string{"-wal", "-shm", "-journal"} {
		if _, e = os.Lstat(src + ext); !os.IsNotExist(e) {
			return report, errors.New("use a standalone frozen SQLite backup")
		}
	}
	target, e := filepath.Abs(o.Target)
	if e != nil {
		return report, e
	}
	if _, e = os.Lstat(target); !os.IsNotExist(e) {
		return report, errors.New("target must not exist")
	}
	if o.Root == "" {
		o.Root = filepath.Dir(src)
	}
	root, e := os.OpenRoot(o.Root)
	if e != nil {
		return report, e
	}
	defer root.Close()
	u := url.URL{Scheme: "file", Path: src}
	old, e := sql.Open("sqlite", u.String()+"?mode=ro&immutable=1&_pragma=query_only(1)&_pragma=trusted_schema(0)")
	if e != nil {
		return report, e
	}
	defer old.Close()
	old.SetMaxOpenConns(1)
	if checkDB(old) != nil {
		return report, inconsistent
	}
	var n int
	if old.QueryRow("SELECT count(*) FROM user").Scan(&n) != nil || n != 1 {
		return report, errors.New("expected exactly one V2 owner")
	}
	var owner int64
	var hash, nick, bio, email, avatar string
	if old.QueryRow("SELECT id,password_hash,nickname,description,coalesce(email,''),avatar_url FROM user WHERE username=? AND row_status='NORMAL' AND role IN ('ADMIN','HOST')", o.Name).Scan(&owner, &hash, &nick, &bio, &email, &avatar) != nil {
		return report, errors.New("V2 owner mismatch")
	}
	var blocked int
	if e = old.QueryRow(`WITH settings(value) AS (
 SELECT value FROM user_setting WHERE user_id=? AND key='TAGS'
 UNION ALL SELECT value FROM system_setting WHERE name='TAGS')
 SELECT count(*) FROM settings,json_tree(settings.value) j WHERE j.key IN ('blurContent','blur_content') AND j.type!='false'`, owner).Scan(&blocked); e != nil || blocked > 0 {
		return report, errors.New("V2 tag privacy rules require review")
	}
	if _, e = bcrypt.Cost([]byte(hash)); e != nil {
		return report, errors.New("expected bcrypt password")
	}
	if !o.Dry && len(o.Password) > 72 {
		return report, errors.New("V2 password exceeds bcrypt limit")
	}
	if o.Dry {
		o.Password = rand.Text()
	} else if bcrypt.CompareHashAndPassword([]byte(hash), []byte(o.Password)) != nil {
		return report, errors.New("V2 password verification failed")
	}
	if e = old.QueryRow("SELECT count(*) FROM sqlite_schema WHERE type='table' AND name='pianke_passkey'").Scan(&n); e != nil {
		return report, e
	}
	if n > 0 {
		if e = old.QueryRow("SELECT count(*) FROM pianke_passkey WHERE owner=?", owner).Scan(&report.Passkeys); e != nil {
			return report, e
		}
	}
	parent := filepath.Dir(target)
	stage, e := os.MkdirTemp(parent, ".pianke-v2-")
	if e != nil {
		return report, e
	}
	defer os.RemoveAll(stage)
	dir := filepath.Join(stage, "objects")
	if e = os.Mkdir(dir, 0700); e != nil {
		return report, e
	}
	db, e := database.Open(stage)
	if e != nil {
		return report, e
	}
	defer db.Close()
	auth := identity.Service{DB: db}
	if e = auth.Initialize(o.Name, o.Password); e != nil {
		return report, errors.New("owner or password does not meet Pianke requirements")
	}
	tx, e := db.Begin()
	if e != nil {
		return report, e
	}
	defer tx.Rollback()
	if e = copyProfile(old, tx, owner, email, nick, bio, avatar); e != nil {
		return report, e
	}
	if e = report.copyKeys(old, tx, owner, o.RP); e != nil {
		return report, e
	}
	if e = report.copyEntries(old, tx, owner); e != nil {
		return report, e
	}
	if e = report.copyMedia(old, tx, owner, root, o.Prefix, dir); e != nil {
		return report, e
	}
	if e = tx.Commit(); e != nil {
		return report, e
	}
	if checkDB(db) != nil {
		return report, inconsistent
	}
	store := Store{DB: db, Dir: dir}
	manifest, records, e := store.collect(context.Background(), "v1.0.0-rc.5")
	if e != nil || manifest.Counts.Memos != report.Entries || manifest.Counts.Attachments != report.Attachments {
		return report, inconsistent
	}
	for _, r := range records {
		var body, state, ref string
		var created, updated int64
		var payload string
		if e = old.QueryRow("SELECT content,row_status,created_ts,updated_ts,payload,coalesce((SELECT m.uid FROM memo_relation x JOIN memo m ON m.id=x.related_memo_id WHERE x.memo_id=memo.id),'') FROM memo WHERE uid=? AND id=?", r.UID, r.Info.ID).Scan(&body, &state, &created, &updated, &payload, &ref); e != nil || sum([]byte(body)) != r.Info.SHA || state != r.State || created != r.Created.Unix() || updated != r.Updated.Unix() || len(r.Relations) == 0 != (ref == "") || ref != "" && r.Relations[0].Memo != ref {
			return report, inconsistent
		}
		var loc struct{ Location *location }
		if json.Unmarshal([]byte(payload), &loc) != nil || (loc.Location == nil) != (r.Location == nil) || r.Location != nil && *loc.Location != *r.Location {
			return report, inconsistent
		}
		if len(r.Files) == 0 {
			continue
		}
		sourceFiles, readErr := old.Query("SELECT id,uid,filename,size,created_ts,updated_ts FROM attachment WHERE memo_id=? ORDER BY updated_ts DESC,id DESC", r.Info.ID)
		if readErr != nil {
			return report, readErr
		}
		for _, a := range r.Files {
			var oldID, sizeV2, createdV2, updatedV2 int64
			var uidV2, nameV2 string
			if !sourceFiles.Next() || sourceFiles.Scan(&oldID, &uidV2, &nameV2, &sizeV2, &createdV2, &updatedV2) != nil || oldID != a.Info.ID || uidV2 != a.UID || nameV2 != a.Name || sizeV2 != a.Size || createdV2 != a.Created.Unix() || updatedV2 != a.Info.Updated {
				return report, inconsistent
			}

			f, err := os.Open(filepath.Join(dir, a.UID))
			if err != nil {
				return report, err
			}
			h := sha256.New()
			size, err := io.Copy(h, f)
			f.Close()
			if err != nil || size != a.Size || fmt.Sprintf("%x", h.Sum(nil)) != a.SHA {
				return report, inconsistent
			}
		}
		if sourceFiles.Next() || sourceFiles.Err() != nil {
			return report, inconsistent
		}
		sourceFiles.Close()
	}
	if e = db.Close(); e != nil {
		return report, e
	}
	report.Verified = true
	if o.Dry {
		return report, nil
	}
	for _, d := range []string{dir, stage} {
		if e = syncDir(d); e != nil {
			return report, e
		}
	}
	if e = unix.Renameat2(unix.AT_FDCWD, stage, unix.AT_FDCWD, target, unix.RENAME_NOREPLACE); e != nil {
		return report, e
	}
	report.Published = true
	return report, syncDir(parent)
}

func copyProfile(old *sql.DB, tx *sql.Tx, id int64, email, nick, bio, avatar string) error {
	var portrait, raw []byte
	if avatar != "" {
		prefix, data, ok := strings.Cut(avatar, ",")
		if !ok || !strings.HasPrefix(prefix, "data:image/") || !strings.HasSuffix(prefix, ";base64") || len(data) > 16<<20 {
			return errors.New("unsupported V2 avatar, no external fetch")
		}
		var err error
		raw, err = base64.StdEncoding.DecodeString(data)
		if err != nil {
			return inconsistent
		}
		cfg, format, err := image.DecodeConfig(bytes.NewReader(raw))
		if err != nil || tooLarge(cfg, format) || format == "heic" {
			return inconsistent
		}
		img, err := imaging.Decode(bytes.NewReader(raw), imaging.AutoOrientation(true))
		if err != nil {
			return inconsistent
		}
		var out bytes.Buffer
		if jpeg.Encode(&out, imaging.Fit(img, 256, 256, imaging.Box), nil) != nil {
			return inconsistent
		}
		portrait = out.Bytes()
	}
	theme := "system"
	rows, err := old.Query("SELECT value FROM user_setting WHERE user_id=? AND key IN ('GENERAL','GENERAL_SETTING','USER_SETTING_GENERAL')", id)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var value string
		var prefs struct{ Theme, Appearance string }
		if rows.Scan(&value) != nil || json.Unmarshal([]byte(value), &prefs) != nil {
			return inconsistent
		}
		for _, item := range []string{prefs.Appearance, prefs.Theme} {
			if item == "dark" || item == "light" || item == "system" {
				theme = item
			}
		}
	}
	if rows.Err() != nil {
		return rows.Err()
	}
	// Preserve the source profile outside session and portable content exports.
	if _, err = tx.Exec("CREATE TABLE v2_owner(id INTEGER PRIMARY KEY,email TEXT NOT NULL,avatar BLOB) STRICT"); err != nil {
		return err
	}
	if _, err = tx.Exec("INSERT INTO v2_owner VALUES(?,?,?)", id, email, raw); err != nil {
		return err
	}
	_, err = tx.Exec("UPDATE profile SET nickname=?,bio=?,avatar=?,theme=? WHERE id=1", nick, bio, portrait, theme)
	return err
}

func (r *V2Report) copyEntries(old *sql.DB, tx *sql.Tx, owner int64) error {
	rows, err := old.Query("SELECT id,uid,creator_id,created_ts,updated_ts,row_status,content,payload,visibility,pinned,space_id FROM memo ORDER BY id")
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id, user, created, updated int64
		var uid, state, body, payload, visibility string
		var pinned int
		var space sql.NullInt64
		if err = rows.Scan(&id, &uid, &user, &created, &updated, &state, &body, &payload, &visibility, &pinned, &space); err != nil {
			return err
		}
		if id <= 0 || user != owner || !objectID.MatchString(uid) || visibility != "PRIVATE" || pinned != 0 || space.Valid || !utf8.ValidString(body) || len(body) > 65536 {
			return fmt.Errorf("memo %d: ownership, visibility or content", id)
		}
		var data struct {
			Location *struct {
				Placeholder         string
				Latitude, Longitude *float64
			}
			Property, Tags json.RawMessage
		}
		dec := json.NewDecoder(strings.NewReader(payload))
		dec.DisallowUnknownFields()
		if !json.Valid([]byte(payload)) || dec.Decode(&data) != nil {
			return fmt.Errorf("memo %d: unexpected payload", id)
		}
		var place, lat, lon any
		if l := data.Location; l != nil {
			p := Place{l.Placeholder, l.Latitude, l.Longitude}
			if !p.valid() {
				return fmt.Errorf("memo %d: invalid location", id)
			}
			place, lat, lon = p.Name, p.Lat, p.Lon
			r.Places++
		}
		if _, err = tx.Exec("INSERT INTO entry(id,uid,created_s,updated_s,body,state,place,lat,lon,was_reference) VALUES(?,?,?,?,?,?,?,?,?,0)", id, uid, created, updated, body, state, place, lat, lon); err != nil {
			return err
		}
		r.Entries++
		if state == "ARCHIVED" {
			r.Archived++
		}
	}
	if rows.Err() != nil {
		return rows.Err()
	}
	edges, err := old.Query("SELECT memo_id,related_memo_id,type FROM memo_relation")
	if err != nil {
		return err
	}
	defer edges.Close()
	for edges.Next() {
		var from, to int64
		var kind string
		if edges.Scan(&from, &to, &kind) != nil || kind != "REFERENCE" || from == to {
			return errors.New("invalid V2 relation")
		}
		res, e := tx.Exec("UPDATE entry SET ref_uid=(SELECT uid FROM entry WHERE id=?),was_reference=1 WHERE id=? AND was_reference=0 AND EXISTS(SELECT 1 FROM entry WHERE id=?)", to, from, to)
		if e != nil {
			return e
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return errors.New("multiple or dangling references")
		}
		r.References++
	}
	var bad int
	if tx.QueryRow("SELECT count(*) FROM entry e JOIN entry t ON t.uid=e.ref_uid WHERE t.was_reference=1").Scan(&bad) != nil || bad > 0 {
		return errors.New("nested or cyclic references")
	}
	return edges.Err()
}
