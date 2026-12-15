// Package identity owns the single local account. Callers enforce same-origin writes.
package identity

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"errors"
	"golang.org/x/crypto/argon2"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

type Service struct {
	DB       *sql.DB
	Scope    string
	mu       sync.Mutex
	window   time.Time
	failures int
	keys     *keyStore
}

func (s *Service) Ready() (bool, error) {
	var yes bool
	err := s.DB.QueryRow("SELECT EXISTS(SELECT 1 FROM owner)").Scan(&yes)
	return yes, err
}
func Token() string { b := make([]byte, 32); rand.Read(b); return hex.EncodeToString(b) }
func (s *Service) hash(t string) []byte {
	v := sha256.Sum256([]byte(s.Scope + "\x00" + t))
	return v[:]
}
func derive(pass string, salt []byte) []byte {
	return argon2.IDKey([]byte(pass), salt, 3, 32768, 1, 32)
}

// Initialize never creates a browser session and never replaces an existing owner.
func (s *Service) Initialize(name, pass string) error {
	if !valid(name, pass) {
		return errors.New("expected account name and a 10–512 byte password")
	}
	salt := make([]byte, 16)
	rand.Read(salt)
	if _, err := s.DB.Exec("INSERT INTO owner VALUES(1,?,?,?)", name, salt, derive(pass, salt)); err != nil {
		return errors.New("cannot initialize account; check existing owner and directory")
	}
	return nil
}
func valid(name, pass string) bool {
	return name != "" && len(name) <= 80 && name == strings.TrimSpace(name) && utf8.ValidString(name) && utf8.ValidString(pass) && utf8.RuneCountInString(pass) >= 10 && len(pass) <= 512
}

// Bound password work and fail fast under concurrent login attempts.
func (s *Service) Login(name, pass string, setup bool, device string) (string, int) {
	if !s.mu.TryLock() {
		return "", 429
	}
	defer s.mu.Unlock()
	if s.limited() {
		return "", 429
	}
	if (setup && !valid(name, pass)) || len(pass) > 512 || len(pass) < 10 || len(name) > 80 {
		return "", 400
	}
	ready, err := s.Ready()
	if err != nil {
		return "", 500
	}
	if ready == setup {
		return "", 409
	}
	var salt, digest []byte
	if setup {
		salt = make([]byte, 16)
		rand.Read(salt)
		digest = derive(pass, salt)
	} else {
		var existing string
		if err = s.DB.QueryRow("SELECT name,salt,digest FROM owner").Scan(&existing, &salt, &digest); err != nil {
			return "", 500
		}
		if subtle.ConstantTimeCompare(derive(pass, salt), digest) != 1 || existing != name {
			s.failures++
			return "", 401
		}
	}
	tx, err := s.DB.Begin()
	if err != nil {
		return "", 500
	}
	defer tx.Rollback()
	if setup {
		if _, err = tx.Exec("INSERT INTO owner VALUES(1,?,?,?)", name, salt, digest); err != nil {
			return "", 409
		}
	}
	s.failures = 0
	return s.issue(tx, device)
}
func (s *Service) issue(tx *sql.Tx, device string) (string, int) {
	t := Token()
	if _, err := tx.Exec("DELETE FROM session WHERE created <= unixepoch()-2592000 OR seen <= unixepoch()-604800"); err != nil {
		return "", 500
	}
	if _, err := tx.Exec("INSERT INTO session VALUES(?,?,unixepoch(),unixepoch(),?)", s.hash(t), Token(), device); err != nil {
		return "", 500
	}
	if tx.Commit() != nil {
		return "", 500
	}
	return t, 200
}

const activeSession = "SELECT csrf FROM session WHERE hash=? AND created>unixepoch()-2592000 AND seen>unixepoch()-604800"

var ErrSessionEnded = errors.New("session ended")

// Recheck in the same transaction that commits a potentially slow upload.
func (s *Service) PublishGuard(token, expected string) func(*sql.Tx) error {
	return func(tx *sql.Tx) error {
		var csrf string
		err := tx.QueryRow(activeSession, s.hash(token)).Scan(&csrf)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrSessionEnded
		}
		if err != nil {
			return err
		}
		if csrf == "" || csrf != expected {
			return ErrSessionEnded
		}
		return nil
	}
}

func (s *Service) Check(t string) string { return s.Session(t, true) }
func (s *Service) Session(t string, touch bool) string {
	if len(t) != 64 {
		return ""
	}
	var csrf string
	if s.DB.QueryRow(activeSession, s.hash(t)).Scan(&csrf) != nil {
		return ""
	}
	if touch {
		s.DB.Exec("UPDATE session SET seen=unixepoch() WHERE hash=? AND seen<unixepoch()-300", s.hash(t))
	}
	return csrf
}
func (s *Service) Logout(t string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.DB.Exec("DELETE FROM session WHERE hash=?", s.hash(t))
	return err
}
