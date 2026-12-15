package identity

import (
	"bytes"
	"crypto/rand"
	"crypto/subtle"
	"image/jpeg"
	"strings"
	"time"
	"unicode/utf8"
)

type Profile struct {
	Nickname string `json:"nickname"`
	Bio      string `json:"bio"`
	Theme    string `json:"theme"`
	Avatar   []byte `json:"avatar"`
}
type Device struct {
	Device  string `json:"device"`
	Created int64  `json:"created"`
	Seen    int64  `json:"seen"`
	Current bool   `json:"current"`
}
type KeyInfo struct {
	ID      int64  `json:"id"`
	Label   string `json:"label"`
	Created int64  `json:"created"`
}
type Account struct {
	Profile
	Name    string    `json:"name"`
	Devices []Device  `json:"devices"`
	Keys    []KeyInfo `json:"keys"`
}

func (s *Service) Account(token string) (Account, error) {
	a := Account{Keys: []KeyInfo{}, Devices: []Device{}}
	err := s.DB.QueryRow("SELECT name,nickname,bio,theme,avatar FROM owner,profile").Scan(&a.Name, &a.Nickname, &a.Bio, &a.Theme, &a.Avatar)
	if err != nil {
		return a, err
	}
	rows, err := s.DB.Query("SELECT device,created,seen,hash=? FROM session WHERE created>unixepoch()-2592000 AND seen>unixepoch()-604800 ORDER BY 4 DESC,seen DESC", s.hash(token))
	if err != nil {
		return a, err
	}
	defer rows.Close()
	for rows.Next() {
		var d Device
		if err = rows.Scan(&d.Device, &d.Created, &d.Seen, &d.Current); err != nil {
			return a, err
		}
		a.Devices = append(a.Devices, d)
	}
	if err = rows.Err(); err != nil || s.keys == nil {
		return a, err
	}
	keys, err := s.DB.Query("SELECT id,label,created FROM passkey WHERE rp=? ORDER BY id", s.keys.rp)
	if err != nil {
		return a, err
	}
	defer keys.Close()
	for keys.Next() {
		var k KeyInfo
		if err = keys.Scan(&k.ID, &k.Label, &k.Created); err != nil {
			return a, err
		}
		a.Keys = append(a.Keys, k)
	}
	return a, keys.Err()
}
func (s *Service) Save(token string, p Profile) int {
	if utf8.RuneCountInString(p.Nickname) > 40 || utf8.RuneCountInString(p.Bio) > 160 || len(p.Avatar) > 256<<10 || (p.Theme != "light" && p.Theme != "dark" && p.Theme != "system") {
		return 400
	}
	if len(p.Avatar) > 0 {
		cfg, err := jpeg.DecodeConfig(bytes.NewReader(p.Avatar))
		if err != nil || cfg.Width > 256 || cfg.Height > 256 {
			return 400
		}
		var old []byte
		if s.DB.QueryRow("SELECT avatar FROM profile").Scan(&old) != nil {
			return 500
		}
		if !bytes.Equal(old, p.Avatar) {
			img, err := jpeg.Decode(bytes.NewReader(p.Avatar))
			if err != nil {
				return 400
			}
			var clean bytes.Buffer
			if jpeg.Encode(&clean, img, &jpeg.Options{Quality: 90}) != nil {
				return 500
			}
			p.Avatar = clean.Bytes()
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.Check(token) == "" {
		return 401
	}
	if _, err := s.DB.Exec("UPDATE profile SET nickname=?,bio=?,theme=?,avatar=?", strings.TrimSpace(p.Nickname), strings.TrimSpace(p.Bio), p.Theme, p.Avatar); err != nil {
		return 500
	}
	return 204
}
func (s *Service) limited() bool {
	now := time.Now()
	if now.Sub(s.window) >= time.Minute {
		s.failures = 0
		s.window = now
	}
	return s.failures >= 5
}

// Caller holds mu for every password operation, including interactive confirmation.
func (s *Service) verify(token, pass string) int {
	if s.Check(token) == "" {
		return 401
	}
	if s.limited() {
		return 429
	}
	if len(pass) > 512 {
		return 400
	}
	var salt, digest []byte
	if s.DB.QueryRow("SELECT salt,digest FROM owner").Scan(&salt, &digest) != nil {
		return 500
	}
	if subtle.ConstantTimeCompare(derive(pass, salt), digest) != 1 {
		s.failures++
		return 422
	}
	return 200
}
func (s *Service) ChangePassword(token, current, next string) int {
	if !valid("owner", next) || current == next {
		return 400
	}
	if !s.mu.TryLock() {
		return 429
	}
	defer s.mu.Unlock()
	if code := s.verify(token, current); code != 200 {
		return code
	}
	salt := make([]byte, 16)
	rand.Read(salt)
	digest := derive(next, salt)
	tx, err := s.DB.Begin()
	if err != nil {
		return 500
	}
	defer tx.Rollback()
	if _, err = tx.Exec("UPDATE owner SET salt=?,digest=?", salt, digest); err != nil {
		return 500
	}
	if _, err = tx.Exec("DELETE FROM session"); err != nil || tx.Commit() != nil {
		return 500
	}
	s.failures = 0
	return 204
}
func (s *Service) RevokeOthers(token string) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.Check(token) == "" {
		return 401
	}
	if _, err := s.DB.Exec("DELETE FROM session WHERE hash<>?", s.hash(token)); err != nil {
		return 500
	}
	return 204
}

// SetTheme updates only the appearance, keeping imported profile fields intact.
func (s *Service) SetTheme(token, theme string) int {
	if theme != "light" && theme != "dark" {
		return 400
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.Check(token) == "" {
		return 401
	}
	if _, err := s.DB.Exec("UPDATE profile SET theme=?", theme); err != nil {
		return 500
	}
	return 204
}
