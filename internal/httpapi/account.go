package httpapi

import (
	"bytes"
	"github.com/marloweeeeeee/pianke-app/internal/identity"
	"io"
	"net/http"
	"strings"
)

// Coarse labels distinguish sessions without storing addresses or full user agents.
func device(ua string) string {
	for _, name := range []string{"iPhone", "iPad", "Android", "Windows", "Macintosh", "Linux"} {
		if strings.Contains(ua, name) {
			return name
		}
	}
	return "浏览器"
}
func sessionCookie(w http.ResponseWriter, secure bool, name, value string) {
	age := 2592000
	if value == "" {
		age = -1
	}
	http.SetCookie(w, &http.Cookie{Name: name, Value: value, MaxAge: age, Path: "/", HttpOnly: true, Secure: secure, SameSite: http.SameSiteStrictMode})
}
func keyFlow(w http.ResponseWriter, r *http.Request, auth *identity.Service, token, cookie string, register bool) {
	if r.Header.Get("Content-Type") != "application/json" {
		w.WriteHeader(400)
		return
	}
	const ticket = "__Host-pianke-ceremony"
	if strings.HasSuffix(r.URL.Path, "/begin") {
		var in struct{ Password, Label string }
		if !parse(http.MaxBytesReader(w, r.Body, 4096), &in) {
			w.WriteHeader(400)
			return
		}
		options, id, code := auth.BeginKey(register, token, in.Password, in.Label)
		if code != 200 {
			w.WriteHeader(code)
			return
		}
		http.SetCookie(w, &http.Cookie{Name: ticket, Value: id, Path: "/", HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode, MaxAge: 120})
		reply(w, options)
		return
	}
	c, err := r.Cookie(ticket)
	if err != nil {
		w.WriteHeader(403)
		return
	}
	sessionCookie(w, true, ticket, "")
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 65536))
	if err != nil {
		w.WriteHeader(413)
		return
	}
	r.Body = io.NopCloser(bytes.NewReader(body))
	t, code := auth.FinishKey(register, token, c.Value, device(r.UserAgent()), r)
	if code == 200 {
		sessionCookie(w, true, cookie, t)
	}
	w.WriteHeader(code)
}
