package identity

import (
	"github.com/marloweeeeeee/pianke-app/internal/database"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestAccountBoundaries(t *testing.T) {
	db, err := database.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	s := &Service{DB: db, Scope: "http://127.0.0.1:5231"}
	if s.EnableKeys() {
		t.Fatal("keys enabled on HTTP")
	}
	s.Scope = "https://example.org"
	if !s.EnableKeys() {
		t.Fatal("missing WebAuthn")
	}
	const pass = "temporary-password"
	token, code := s.Login("user", pass, true, "test")
	if code != 200 {
		t.Fatal(code)
	}
	if s.Save(token, Profile{Theme: "unknown"}) != 400 || s.Save(token, Profile{Theme: "system", Avatar: []byte("invalid")}) != 400 {
		t.Fatal("invalid profile accepted")
	}
	if s.Save(token, Profile{Theme: "dark", Nickname: "示例"}) != 204 {
		t.Fatal("save")
	}
	if s.SetTheme(token, "unknown") != 400 || s.SetTheme("", "light") != 401 || s.SetTheme(token, "light") != 204 {
		t.Fatal("theme validation")
	}
	if a, err := s.Account(token); err != nil || a.Nickname != "示例" || a.Theme != "light" {
		t.Fatal("theme must preserve profile")
	}
	if _, _, code = s.BeginKey(true, token, "wrong", "test"); code != 422 {
		t.Fatal(code)
	}
	if s.ChangePassword(token, "incorrect", "new-password") != 422 || s.Check(token) == "" {
		t.Fatal("bad confirmation")
	}
	if s.RemoveKey(token, "wrong", 1) != 422 {
		t.Fatal("key confirmation")
	}
	_, id, code := s.BeginKey(true, token, pass, "test")
	if code != 200 {
		t.Fatal(code)
	}
	if _, code = s.FinishKey(true, Token(), id, "", nil); code != 403 {
		t.Fatal("wrong session")
	}
	if _, code = s.FinishKey(true, token, id, "", nil); code != 403 {
		t.Fatal("replayed challenge")
	}
	_, id, code = s.BeginKey(false, "", "", "")
	if code != 200 {
		t.Fatal(code)
	}
	c := s.keys.pending[id]
	c.expires = time.Now().Add(-time.Second)
	s.keys.pending[id] = c
	if _, code = s.FinishKey(false, "", id, "", nil); code != 403 {
		t.Fatal("expired challenge")
	}
	_, id, _ = s.BeginKey(false, "", "", "")
	r := httptest.NewRequest("POST", "https://example.org", strings.NewReader("{}"))
	if _, code = s.FinishKey(false, "", id, "", r); code != 401 {
		t.Fatal(code)
	}
	if _, code = s.FinishKey(false, "", id, "", nil); code != 403 {
		t.Fatal("replayed login")
	}
	if _, err = db.Exec("UPDATE session SET seen=unixepoch()-600"); err != nil {
		t.Fatal(err)
	}
	if s.Session(token, false) == "" {
		t.Fatal("session missing")
	}
	var age int
	if db.QueryRow("SELECT unixepoch()-seen FROM session").Scan(&age) != nil || age < 600 {
		t.Fatal("poll extended session")
	}
	if s.Logout(token) != nil || s.Save(token, Profile{Theme: "system"}) != 401 {
		t.Fatal("revoked profile update")
	}
}
