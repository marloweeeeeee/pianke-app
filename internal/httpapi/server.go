// Package httpapi is the same-origin adapter for local and TLS-proxied instances.
package httpapi

import (
	"bytes"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"github.com/marloweeeeeee/pianke-app/internal/identity"
	"github.com/marloweeeeeee/pianke-app/internal/journal"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"
)

// Until the first byte we can return a readable error. After that, only an
// interrupted transfer accurately signals that the ZIP must not be kept.
type download struct {
	http.ResponseWriter
	started bool
}

func (d *download) Write(b []byte) (int, error) { d.started = true; return d.ResponseWriter.Write(b) }

func reply(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}
func parse(r io.Reader, v any) bool {
	dec := json.NewDecoder(r)
	dec.DisallowUnknownFields()
	return dec.Decode(v) == nil && dec.Decode(new(any)) == io.EOF
}
func status(w http.ResponseWriter, err error) {
	var large *http.MaxBytesError
	var photo *journal.PhotoError
	switch {
	case errors.Is(err, identity.ErrSessionEnded):
		w.WriteHeader(http.StatusUnauthorized)
	case errors.Is(err, journal.Expired):
		w.Header().Set("X-Pianke-Stage", "expired")
		w.WriteHeader(http.StatusGone)
	case errors.Is(err, journal.Missing):
		w.WriteHeader(404)
	case errors.As(err, &photo):
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(400)
		json.NewEncoder(w).Encode(map[string]any{"photo": photo.Index, "reason": photo.Reason})
	case errors.As(err, &large):
		w.WriteHeader(413)
	case errors.Is(err, journal.Invalid):
		w.WriteHeader(400)
	case errors.Is(err, journal.Conflict):
		w.WriteHeader(409)

	default:
		w.WriteHeader(500)
	}
}
func New(origin, build string, ui fs.FS, db *sql.DB, dir string) http.Handler {
	secure := strings.HasPrefix(origin, "https://")
	_, host, _ := strings.Cut(origin, "://")
	cookie := "pianke_local"
	if secure {
		cookie = "__Host-pianke"
	}
	auth := &identity.Service{DB: db, Scope: origin}
	keys := auth.EnableKeys()
	store := journal.Store{DB: db, Dir: dir}
	stage, stageErr := journal.NewStaging(dir)
	files := http.FileServerFS(ui)
	_, sourceErr := fs.Stat(ui, "assets/source.tar.gz")
	maps := mapsFromEnv()
	exports := make(chan struct{}, 1)
	// A slow background upload must not reject a publish in another tab.
	uploads := make(chan struct{}, 1)
	stagingUploads := make(chan struct{}, 1)
	// This server holds the exclusive volume lock. A fresh epoch also invalidates
	// clients that missed changes while the process was offline.
	var revision atomic.Value
	revision.Store(rand.Text())
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; worker-src 'self' blob:; media-src 'self' blob:; img-src 'self' blob: data: https://t0.tianditu.gov.cn; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
		if r.Host != host || r.Method == "POST" && r.Header.Get("Origin") != origin {
			w.WriteHeader(403)
			return
		}
		if r.Method != "GET" && r.Method != "POST" {
			w.WriteHeader(405)
			return
		}
		if r.URL.Path == "/healthz" && r.Method == "GET" {
			if db.PingContext(r.Context()) != nil {
				w.WriteHeader(503)
				return
			}
			reply(w, map[string]string{"build": build})
			return
		}
		if secure && r.URL.Path == "/api/setup" {
			w.WriteHeader(404)
			return
		}
		if !strings.HasPrefix(r.URL.Path, "/api/") {
			if r.Method == "GET" && (r.URL.Path == "/" || strings.HasPrefix(r.URL.Path, "/assets/") && !strings.HasSuffix(r.URL.Path, "/")) {
				// A native same-origin POST otherwise sends Origin: null under no-referrer.
				if r.URL.Path == "/" {
					w.Header().Set("Referrer-Policy", "same-origin")
				}
				if r.URL.Path == "/assets/probe.heic" {
					w.Header().Set("Content-Type", "image/heic")
				}
				if r.URL.Path == "/assets/manifest.webmanifest" {
					w.Header().Set("Content-Type", "application/manifest+json")
				}
				files.ServeHTTP(w, r)
				return
			}
			w.WriteHeader(404)
			return
		}
		var token string
		if c, err := r.Cookie(cookie); err == nil {
			token = c.Value
		}
		csrf := auth.Session(token, r.URL.Path != "/api/session")
		route := r.Method + " " + r.URL.Path
		switch route {
		case "GET /api/session":
			ready, err := auth.Ready()
			if err != nil {
				status(w, err)
				return
			}
			payload := map[string]any{"ready": ready, "csrf": csrf, "build": build, "passkeys": keys}
			if csrf != "" {
				payload["revision"] = revision.Load()
				payload["source"] = sourceErr == nil
				payload["maps"] = map[string]any{"amap": maps.amap != "", "tiandituKey": maps.tdt}
			}
			reply(w, payload)
			return
		case "POST /api/passkey/login/begin", "POST /api/passkey/login/finish":
			keyFlow(w, r, auth, token, cookie, false)
			return
		case "POST /api/login", "POST /api/setup":
			var input struct{ Name, Password string }
			if r.Header.Get("Content-Type") != "application/json" || !parse(http.MaxBytesReader(w, r.Body, 4096), &input) {
				w.WriteHeader(400)
				return
			}
			t, code := auth.Login(input.Name, input.Password, r.URL.Path == "/api/setup", device(r.UserAgent()))
			if code == 200 {
				sessionCookie(w, secure, cookie, t)
			}
			if code == 429 {
				w.Header().Set("Retry-After", "60")
			}
			w.WriteHeader(code)
			return
		}
		if csrf == "" {
			w.WriteHeader(401)
			return
		}
		// Native form submission lets the browser stream a large download directly to disk.
		if route == "POST /api/export" {
			r.Body = http.MaxBytesReader(w, r.Body, 4096)
			if r.ParseForm() != nil || r.PostForm.Get("csrf") != csrf {
				w.WriteHeader(403)
				return
			}
			select {
			case exports <- struct{}{}:
				defer func() { <-exports }()
			default:
				http.Error(w, "已有导出正在进行。", 429)
				return
			}
			w.Header().Set("Content-Type", "application/zip")
			w.Header().Set("Content-Disposition", `attachment; filename="pianke-`+time.Now().UTC().Format("20060102")+`.zip"`)
			controller := http.NewResponseController(w)
			_ = controller.SetWriteDeadline(time.Now().Add(6 * time.Hour))
			defer controller.SetWriteDeadline(time.Time{})
			stream := &download{ResponseWriter: w}
			version, _, _ := strings.Cut(build, " ")
			if err := store.Export(r.Context(), stream, ui, version); err != nil {
				if !stream.started {
					w.Header().Del("Content-Disposition")
					w.Header().Del("Content-Type")
					http.Error(w, "导出未完成。请核对原件和导出容量限制，原记录未更改。", 500)
					return
				}
				panic(http.ErrAbortHandler)
			}
			return
		}
		if r.Method == "POST" && csrf != r.Header.Get("X-CSRF") {
			w.WriteHeader(403)
			return
		}
		switch route {
		case "POST /api/map/places":
			maps.places(w, r)
		case "GET /api/storage":
			var entries, photos, audio, database, attachments, heic int64
			err := db.QueryRowContext(r.Context(), `SELECT (SELECT count(*) FROM entry),count(*),count(*) FILTER (WHERE mime='image/heic'),
 coalesce(sum(size) FILTER (WHERE mime LIKE 'image/%' OR mime LIKE 'video/%'),0),
 coalesce(sum(size) FILTER (WHERE mime LIKE 'audio/%'),0),
 (SELECT page_count FROM pragma_page_count)*(SELECT page_size FROM pragma_page_size) FROM media`).Scan(&entries, &attachments, &heic, &photos, &audio, &database)
			if err != nil {
				status(w, err)
				return
			}
			members, mediaBytes := journal.ExportBudget(entries, attachments, heic, photos+audio)
			reply(w, map[string]int64{"exportFiles": members, "exportFileLimit": journal.MaxExportFiles, "exportMedia": mediaBytes, "exportMediaLimit": journal.MaxExportMedia, "entries": entries, "photos": photos, "audio": audio, "database": database, "updated": time.Now().Unix()})
		case "GET /api/account":
			a, err := auth.Account(token)
			if err != nil {
				status(w, err)
				return
			}
			reply(w, a)
		case "POST /api/theme":
			var in struct{ Theme string }
			if !parse(http.MaxBytesReader(w, r.Body, 128), &in) {
				w.WriteHeader(400)
				return
			}
			w.WriteHeader(auth.SetTheme(token, in.Theme))
		case "POST /api/profile":
			var p identity.Profile
			if !parse(http.MaxBytesReader(w, r.Body, 384<<10), &p) {
				w.WriteHeader(400)
				return
			}
			w.WriteHeader(auth.Save(token, p))
		case "POST /api/password":
			var in struct{ Current, Next string }
			if !parse(http.MaxBytesReader(w, r.Body, 4096), &in) {
				w.WriteHeader(400)
				return
			}
			code := auth.ChangePassword(token, in.Current, in.Next)
			if code == 204 {
				if stage != nil {
					stage.Revoke(func(string) bool { return true })
				}
				sessionCookie(w, secure, cookie, "")
			}
			w.WriteHeader(code)
		case "POST /api/revoke":
			code := auth.RevokeOthers(token)
			if code == 204 && stage != nil {
				stage.Revoke(func(owner string) bool { return owner != csrf })
			}
			w.WriteHeader(code)
		case "POST /api/passkey/add/begin", "POST /api/passkey/add/finish":
			keyFlow(w, r, auth, token, cookie, true)
		case "POST /api/passkey/remove":
			var in struct {
				ID       int64
				Password string
			}
			if !parse(http.MaxBytesReader(w, r.Body, 4096), &in) {
				w.WriteHeader(400)
				return
			}
			w.WriteHeader(auth.RemoveKey(token, in.Password, in.ID))
		case "POST /api/logout":
			if err := auth.Logout(token); err != nil {
				status(w, err)
				return
			}
			if stage != nil {
				stage.Revoke(func(owner string) bool { return owner == csrf })
			}
			sessionCookie(w, secure, cookie, "")
			w.WriteHeader(204)
		case "GET /api/places":
			points, err := store.Footprints(r.Context())
			if err != nil {
				status(w, err)
				return
			}
			reply(w, points)
		case "GET /api/album", "POST /api/album":
			var input struct{ Before, Month, Zone string }
			if r.Method == "GET" {
				input.Before = r.URL.Query().Get("before")
			} else if !parse(http.MaxBytesReader(w, r.Body, 1024), &input) {
				w.WriteHeader(400)
				return
			}
			page, err := store.AlbumMonth(r.Context(), input.Before, input.Month, input.Zone)
			if err != nil {
				status(w, err)
				return
			}
			reply(w, page)
		case "POST /api/manage":
			var op struct{ UID, Action string }
			if !parse(http.MaxBytesReader(w, r.Body, 1024), &op) {
				w.WriteHeader(400)
				return
			}
			if err := store.Manage(r.Context(), op.UID, op.Action); err != nil {
				status(w, err)
				return
			}
			revision.Store(rand.Text())
			w.WriteHeader(204)
		case "POST /api/calendar":
			var input struct{ Month, Today, Zone string }
			if !parse(http.MaxBytesReader(w, r.Body, 1024), &input) {
				w.WriteHeader(400)
				return
			}
			data, err := store.Calendar(r.Context(), input.Month, input.Today, input.Zone)
			if err != nil {
				status(w, err)
				return
			}
			reply(w, data)
		case "POST /api/search":
			var input journal.Criteria
			if !parse(http.MaxBytesReader(w, r.Body, 2<<20), &input) {
				w.WriteHeader(400)
				return
			}
			page, err := store.Find(r.Context(), input)
			if err != nil {
				status(w, err)
				return
			}
			reply(w, page)
		case "GET /api/entries":
			page, err := store.List(r.Context(), "", r.URL.Query().Get("before"))
			if err != nil {
				status(w, err)
				return
			}
			reply(w, page)
		case "POST /api/discard":
			var body struct{ Tickets []string }
			if !parse(http.MaxBytesReader(w, r.Body, 4096), &body) || len(body.Tickets) > 9 {
				w.WriteHeader(400)
				return
			}
			if stage != nil {
				for _, ticket := range body.Tickets {
					stage.Discard(csrf, ticket)
				}
			}
			w.WriteHeader(204)
		case "POST /api/stage", "POST /api/entries":
			gate := uploads
			if route == "POST /api/stage" {
				gate = stagingUploads
			}
			select {
			case gate <- struct{}{}:
				defer func() { <-gate }()
			default:
				w.WriteHeader(429)
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, 64<<20)
			reader, err := r.MultipartReader()
			if err != nil {
				w.WriteHeader(400)
				return
			}
			if route == "POST /api/stage" {
				if stageErr != nil {
					w.WriteHeader(503)
					return
				}
				ticket, e := stage.AddUpload(csrf, r.Header.Get("X-Upload-ID"), reader)
				if e != nil {
					status(w, e)
					return
				}
				if r.Context().Err() != nil || auth.Session(token, false) != csrf {
					stage.Discard(csrf, ticket)
					return
				}
				reply(w, map[string]string{"ticket": ticket})
				return
			}
			first, err := reader.NextPart()
			var m journal.Meta
			if err != nil || first.FormName() != "meta" || !parse(io.LimitReader(first, 512<<10), &m) {
				w.WriteHeader(400)
				return
			}
			if err = store.PublishWithStaging(r.Context(), m, reader, stage, csrf, auth.PublishGuard(token, csrf)); err != nil {
				status(w, err)
				return
			}
			revision.Store(rand.Text())
			reply(w, map[string]string{"uid": m.UID})
		default:
			uid, ok := strings.CutPrefix(r.URL.Path, "/api/photos/")
			audio := strings.HasPrefix(r.URL.Path, "/api/audio/")
			if audio {
				uid, ok = strings.CutPrefix(r.URL.Path, "/api/audio/")
			}
			video := strings.HasPrefix(r.URL.Path, "/api/motion/")
			if video {
				uid, ok = strings.CutPrefix(r.URL.Path, "/api/motion/")
			}
			var mime string
			if r.Method != "GET" || !ok || !filepath.IsLocal(uid) || strings.Contains(uid, "/") || db.QueryRow("SELECT mime FROM media WHERE uid=? AND path=uid", uid).Scan(&mime) != nil || audio != strings.HasPrefix(mime, "audio/") || video != strings.HasPrefix(mime, "video/") {
				w.WriteHeader(404)
				return
			}
			if !audio && r.URL.Query().Get("size") == "thumb" {
				if _, err := os.Stat(filepath.Join(dir, uid+".thumb")); err == nil {
					mime = "image/jpeg"
					uid += ".thumb"
				}
			}
			if mime == "image/heic" && (r.URL.Query().Get("size") == "view" || r.URL.Query().Get("size") == "thumb") {
				f, err := os.Open(filepath.Join(dir, uid))
				if err != nil {
					w.WriteHeader(404)
					return
				}
				defer f.Close()
				w.Header().Set("Content-Type", "image/jpeg")
				var buf bytes.Buffer
				if journal.HEICView(f, &buf, r.URL.Query().Get("size") == "thumb") != nil {
					w.WriteHeader(500)
					return
				}
				_, _ = buf.WriteTo(w)
				return
			}
			w.Header().Set("Content-Type", mime)
			http.ServeFile(w, r, filepath.Join(dir, uid))
		}
	})
}
