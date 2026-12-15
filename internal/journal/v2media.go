package journal

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	_ "golang.org/x/image/webp"
	"image"
	_ "image/gif"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

func audioType(m string) bool    { return strings.HasPrefix(m, "audio/") }
func movie(m string) bool        { return strings.HasPrefix(m, "video/") }
func legacyStream(m string) bool { return audioType(m) && m != "audio/wav" || movie(m) }
func mediaLimit(m string) int64 {
	if legacyStream(m) {
		return 64 << 20
	}
	return maxAttachment
}
func validMotion(m *string, mime string) bool {
	if m == nil {
		return !movie(mime)
	}
	var v struct{ Family, Role, GroupID string }
	if len(*m) > 4096 || json.Unmarshal([]byte(*m), &v) != nil || audioType(mime) {
		return false
	}
	if v.Family == "APPLE_LIVE_PHOTO" {
		return v.GroupID != "" && (movie(mime) && v.Role == "VIDEO" || !movie(mime) && v.Role == "STILL")
	}
	return v.Family == "ANDROID_MOTION_PHOTO" && v.Role == "CONTAINER" && !movie(mime)
}

// Restrict the offline probe to one already opened file, explicit demuxers
// and the pipe protocol. Never pass the source filename or a remote URL.
func probeStream(f *os.File, m string) (int64, error) {
	if _, e := f.Seek(0, 0); e != nil {
		return 0, e
	}
	format := "mov"
	switch m {
	case "audio/webm":
		format = "matroska"
	case "audio/ogg":
		format = "ogg"
	case "audio/mpeg":
		format = "mp3"
	}
	kind := "a:0"
	if movie(m) {
		kind = "v:0"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "ffprobe", "-v", "error", "-protocol_whitelist", "pipe", "-f", format, "-i", "pipe:0", "-select_streams", kind, "-show_entries", "packet=pts_time,duration_time", "-of", "csv=p=0")
	cmd.Stdin = f
	out, e := cmd.StdoutPipe()
	if e != nil {
		return 0, e
	}
	if e = cmd.Start(); e != nil {
		return 0, e
	}
	data, e := io.ReadAll(io.LimitReader(out, 8<<20))
	out.Close()
	if cmd.Wait() != nil || e != nil || len(data) >= 8<<20 {
		return 0, inconsistent
	}
	var seconds float64
	for _, line := range strings.Split(string(data), "\n") {
		cols := strings.Split(line, ",")
		if len(cols) < 2 {
			continue
		}
		t, err := strconv.ParseFloat(cols[0], 64)
		if err != nil {
			continue
		}
		d, _ := strconv.ParseFloat(cols[1], 64)
		seconds = max(seconds, t+d)
	}
	if !(seconds > 0 && seconds < 86400) {
		return 0, inconsistent
	}
	return max(1, int64(seconds*1000+.5)), nil
}
func (r *V2Report) copyMedia(old *sql.DB, tx *sql.Tx, owner int64, root *os.Root, prefix, dir string) error {
	rows, e := old.Query(`SELECT id,uid,creator_id,created_ts,updated_ts,filename,type,size,memo_id,storage_type,reference,payload,
 CASE WHEN length(blob)<=67108864 THEN blob END FROM attachment ORDER BY memo_id,updated_ts DESC,id DESC`)
	if e != nil {
		return e
	}
	defer rows.Close()
	var last, stamp int64
	var position, voices, photos int
	for rows.Next() {
		var id, user, created, updated, size int64
		var memo sql.NullInt64
		var uid, name, m, storage, ref, payload string
		var blob []byte
		if e = rows.Scan(&id, &uid, &user, &created, &updated, &name, &m, &size, &memo, &storage, &ref, &payload, &blob); e != nil {
			return e
		}
		if user != owner {
			return fmt.Errorf("foreign attachment %d", id)
		}
		if !memo.Valid {
			r.Unbound++
			continue
		}
		if memo.Int64 != last {
			last = memo.Int64
			position = 0
			voices = 0
			photos = 0
		} else if stamp == updated {
			r.OrderTies++
		}
		stamp = updated
		m, _, _ = strings.Cut(m, ";")
		m = strings.ToLower(strings.TrimSpace(m))
		if m == "image/heif" {
			m = "image/heic"
		}
		if id <= 0 || !objectID.MatchString(uid) || extensions[m] == "" || size <= 0 || size > mediaLimit(m) || len(name) == 0 || len(name) > 512 || !utf8.ValidString(name) || position >= 19 {
			return fmt.Errorf("unsupported attachment %d", id)
		}
		var data struct {
			MotionMedia   json.RawMessage
			MediaMetadata struct {
				Photo struct{ SourceExifOrientation *int }
			}
		}
		if json.Unmarshal([]byte(payload), &data) != nil {
			return inconsistent
		}
		var motion *string
		if len(data.MotionMedia) > 0 {
			s := string(data.MotionMedia)
			motion = &s
			if !validMotion(motion, m) {
				return fmt.Errorf("motion %d", id)
			}
		}
		if movie(m) && motion == nil {
			return fmt.Errorf("unpaired video %d", id)
		}
		switch storage {
		case "LOCAL":
			if filepath.IsAbs(ref) {
				if !filepath.IsAbs(prefix) {
					return fmt.Errorf("attachment %d needs -v2-prefix", id)
				}
				ref, e = filepath.Rel(prefix, ref)
				if e != nil {
					return inconsistent
				}
			}
			if !filepath.IsLocal(ref) {
				return inconsistent
			}
			info, err := root.Stat(ref)
			if err != nil || !info.Mode().IsRegular() || info.Size() != size {
				return fmt.Errorf("missing or changed attachment %d", id)
			}
			f, err := root.Open(ref)
			if err != nil {
				return inconsistent
			}
			blob, e = io.ReadAll(io.LimitReader(f, size+1))
			f.Close()
			if e != nil {
				return inconsistent
			}
		case "", "DATABASE", "ATTACHMENT_STORAGE_TYPE_UNSPECIFIED":
		default:
			return fmt.Errorf("external attachment %d not fetched", id)
		}
		if int64(len(blob)) != size {
			return fmt.Errorf("size mismatch %d", id)
		}
		digest := fmt.Sprintf("%x", sha256.Sum256(blob))
		path := filepath.Join(dir, uid)
		f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
		if err != nil {
			return err
		}
		if _, err = f.Write(blob); err == nil {
			err = f.Sync()
		}
		if err == nil {
			_, err = f.Seek(0, 0)
		}
		var w, h, d any
		if err == nil {
			switch {
			case legacyStream(m):
				d, err = probeStream(f, m)
			case m == "audio/wav":
				d, err = voiceDuration(f, size)
			default:
				cfg, format, e := image.DecodeConfig(bytes.NewReader(blob))
				if e != nil || "image/"+format != m || tooLarge(cfg, format) {
					err = inconsistent
				} else {
					w, h = cfg.Width, cfg.Height
					err = preview(f, path+".thumb", format)
				}
			}
		}
		f.Close()
		if err != nil {
			return fmt.Errorf("attachment %d invalid or missing codec probe", id)
		}
		if movie(m) {
			r.Videos++
		} else if audioType(m) {
			voices++
			r.Audio++
		} else {
			photos++
			r.Photos++
		}
		if voices > 1 || photos > 9 {
			return fmt.Errorf("attachment count on memo %d", last)
		}
		_, e = tx.Exec(`INSERT INTO media(id,uid,entry_id,position,created_s,updated_s,filename,mime,size,sha256,path,width,height,duration_ms,orientation,motion_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, uid, last, position, created, updated, name, m, size, digest, uid, w, h, d, data.MediaMetadata.Photo.SourceExifOrientation, motion)
		if e != nil {
			return e
		}
		position++
		r.Attachments++
		r.Bytes += size
	}
	if rows.Err() != nil {
		return rows.Err()
	}
	return checkPairs(tx)
}
func checkPairs(tx *sql.Tx) error {
	var missing int
	if tx.QueryRow(`SELECT count(*) FROM (SELECT entry_id,json_extract(motion_json,'$.groupId') FROM media WHERE json_extract(motion_json,'$.family')='APPLE_LIVE_PHOTO' GROUP BY 1,2 HAVING count(*)!=2 OR sum(mime LIKE 'video/%')!=1 OR count(DISTINCT json_extract(motion_json,'$.role'))!=2)`).Scan(&missing) != nil || missing != 0 {
		return fmt.Errorf("broken Live Photo pairs")
	}
	return nil
}
