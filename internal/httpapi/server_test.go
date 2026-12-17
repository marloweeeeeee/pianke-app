package httpapi

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"

	"github.com/marloweeeeeee/pianke-app/internal/database"
	"github.com/marloweeeeeee/pianke-app/internal/identity"
)

type beforeRead struct {
	io.Reader
	once func()
}

func (r *beforeRead) Read(p []byte) (int, error) {
	if r.once != nil {
		r.once()
		r.once = nil
	}
	return r.Reader.Read(p)
}

func TestProxyBoundary(t *testing.T) {
	db, err := database.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	const origin = "https://journal.example"
	const pass = "fixture-only-secret"
	owner := identity.Service{DB: db}
	if err = owner.Initialize("fixture", pass); err != nil {
		t.Fatal(err)
	}
	if owner.Initialize("other", pass) == nil {
		t.Fatal("replaced owner")
	}
	t.Setenv("TIANDITU_BROWSER_KEY", "synthetic-tdt")
	t.Setenv("AMAP_WEB_SERVICE_KEY", "synthetic-amap")
	app := New(origin, "v1.0.0-rc.5 test", fstest.MapFS{}, db, t.TempDir())
	var cookie *http.Cookie
	call := func(method, path, from, csrf, body string, expected int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, origin+path, bytes.NewBufferString(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", from)
		r.Header.Set("X-CSRF", csrf)
		r.Header.Set("X-Forwarded-Host", "untrusted.invalid")
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		app.ServeHTTP(w, r)
		if w.Code != expected {
			t.Fatalf("%s %s: %d, want %d", method, path, w.Code, expected)
		}
		return w
	}
	call("GET", "/healthz", "", "", "", 200)
	anon := call("GET", "/api/session", "", "", "", 200).Body.Bytes()
	if bytes.Contains(anon, []byte("synthetic-")) || bytes.Contains(anon, []byte(`"maps"`)) {
		t.Fatal("anonymous map configuration")
	}
	if bytes.Contains(call("GET", "/api/session", "", "", "", 200).Body.Bytes(), []byte("revision")) {
		t.Fatal("anonymous change marker")
	}
	call("POST", "/api/setup", origin, "", "{}", 404)
	call("POST", "/api/login", "https://other.invalid", "", "{}", 403)
	call("GET", "/api/entries", "", "", "", 401)
	call("POST", "/api/stage", origin, "", "", 401)
	call("POST", "/api/discard", origin, "", "", 401)
	call("GET", "/api/account", "", "", "", 401)
	call("GET", "/api/storage", "", "", "", 401)
	call("GET", "/api/map/tile", "", "", "", 401)
	call("POST", "/api/map/places", origin, "", "{}", 401)
	call("POST", "/api/export", origin, "", "", 401)
	call("POST", "/api/passkey/login/begin", "https://other.invalid", "", "{}", 403)
	w := call("POST", "/api/login", origin, "", `{"name":"fixture","password":"fixture-only-secret"}`, 200)
	cookie = w.Result().Cookies()[0]
	if cookie.Name != "__Host-pianke" || cookie.Path != "/" || cookie.Domain != "" || !cookie.Secure || !cookie.HttpOnly || cookie.SameSite != http.SameSiteStrictMode {
		t.Fatal("wrong cookie flags")
	}
	w = call("GET", "/api/session", "", "", "", 200)
	if !bytes.Contains(w.Body.Bytes(), []byte(`"tiandituKey":"synthetic-tdt"`)) || bytes.Contains(w.Body.Bytes(), []byte("synthetic-amap")) || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("incorrect map key exposure")
	}
	call("GET", "/api/map/tile", "", "", "", 404)
	var s struct{ CSRF, Revision string }
	if json.Unmarshal(w.Body.Bytes(), &s) != nil || s.CSRF == "" || s.Revision == "" {
		t.Fatal("session missing")
	}
	call("POST", "/api/manage", origin, "", "{}", 403)
	for _, route := range []string{"stage", "discard", "map/places", "search", "album", "export", "password", "profile", "theme", "revoke", "passkey/add/begin", "passkey/add/finish", "passkey/remove"} {
		call("POST", "/api/"+route, origin, "", "{}", 403)
		call("POST", "/api/"+route, "https://other.invalid", s.CSRF, "{}", 403)
	}
	call("POST", "/api/logout", "https://other.invalid", s.CSRF, "{}", 403)
	// Begin a valid publish, then end the session as the body arrives.
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	if err := writer.WriteField("meta", `{"uid":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","body":"late"}`); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("POST", origin+"/api/entries", &beforeRead{&body, func() {
		call("POST", "/api/logout", origin, s.CSRF, "{}", 204)
	}})
	r.AddCookie(cookie)
	r.Header.Set("Origin", origin)
	r.Header.Set("Content-Type", writer.FormDataContentType())
	r.Header.Set("X-CSRF", s.CSRF)
	late := httptest.NewRecorder()
	app.ServeHTTP(late, r)
	var count int
	if err := db.QueryRow("SELECT count(*) FROM entry").Scan(&count); err != nil || late.Code != 401 || count != 0 {
		t.Fatalf("after logout: status %d, rows %d, err %v", late.Code, count, err)
	}
	call("GET", "/api/album", "", "", "", 401)
}
