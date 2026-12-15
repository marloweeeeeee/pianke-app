package identity

import (
	"bytes"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-webauthn/webauthn/protocol"
	wa "github.com/go-webauthn/webauthn/webauthn"
)

type keyStore struct {
	rp       string
	verifier *wa.WebAuthn
	pending  map[string]challenge
}
type challenge struct {
	expires time.Time
	binding []byte
	label   string
	data    wa.SessionData
}
type owner struct {
	name   string
	handle []byte
	keys   wa.Credentials
}

func (u owner) WebAuthnID() []byte                   { return u.handle }
func (u owner) WebAuthnName() string                 { return u.name }
func (u owner) WebAuthnDisplayName() string          { return u.name }
func (u owner) WebAuthnCredentials() []wa.Credential { return u.keys }

// Called once at startup. RP identity comes only from the configured origin.
func (s *Service) EnableKeys() bool {
	u, err := url.Parse(s.Scope)
	if err != nil || u.Scheme != "https" || net.ParseIP(u.Hostname()) != nil {
		return false
	}
	v, err := wa.New(&wa.Config{RPID: u.Hostname(), RPDisplayName: "片刻", RPOrigins: []string{s.Scope}, AuthenticatorSelection: protocol.AuthenticatorSelection{UserVerification: protocol.VerificationRequired}})
	if err != nil {
		return false
	}
	s.keys = &keyStore{u.Hostname(), v, make(map[string]challenge)}
	return true
}
func (s *Service) owner() (owner, error) {
	var u owner
	if err := s.DB.QueryRow("SELECT name,handle FROM owner,profile").Scan(&u.name, &u.handle); err != nil {
		return u, err
	}
	rows, err := s.DB.Query("SELECT credential FROM passkey WHERE rp=?", s.keys.rp)
	if err != nil {
		return u, err
	}
	defer rows.Close()
	for rows.Next() {
		var raw []byte
		var key wa.Credential
		if err = rows.Scan(&raw); err != nil {
			return u, err
		}
		if err = json.Unmarshal(raw, &key); err != nil {
			return u, err
		}
		u.keys = append(u.keys, key)
	}
	return u, rows.Err()
}
func (s *Service) BeginKey(register bool, token, password, label string) (any, string, int) {
	if !s.mu.TryLock() {
		return nil, "", 429
	}
	defer s.mu.Unlock()
	k := s.keys
	if k == nil {
		return nil, "", 404
	}
	now := time.Now()
	for id, c := range k.pending {
		if !now.Before(c.expires) {
			delete(k.pending, id)
		}
	}
	if len(k.pending) >= 64 {
		return nil, "", 429
	}
	var options any
	var data *wa.SessionData
	var err error
	c := challenge{expires: now.Add(120 * time.Second)}
	if register {
		label = strings.TrimSpace(label)
		if label == "" || utf8.RuneCountInString(label) > 40 {
			return nil, "", 400
		}
		if code := s.verify(token, password); code != 200 {
			return nil, "", code
		}
		u, e := s.owner()
		if e != nil {
			return nil, "", 500
		}
		if len(u.keys) >= 16 {
			return nil, "", 409
		}
		c.binding = s.hash(token)
		c.label = label
		options, data, err = k.verifier.BeginRegistration(u, wa.WithResidentKeyRequirement(protocol.ResidentKeyRequirementRequired), wa.WithExclusions(u.keys.CredentialDescriptors()))
	} else {
		options, data, err = k.verifier.BeginDiscoverableLogin()
	}
	if err != nil {
		return nil, "", 500
	}
	id := Token()
	c.data = *data
	k.pending[id] = c
	return options, id, 200
}

// Consume even failed ceremonies. Registration rechecks the session after the platform prompt.
func (s *Service) FinishKey(register bool, token, id, device string, r *http.Request) (string, int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	k := s.keys
	if k == nil {
		return "", 404
	}
	c, ok := k.pending[id]
	delete(k.pending, id)
	if !ok || !time.Now().Before(c.expires) || register != (c.label != "") {
		return "", 403
	}
	u, err := s.owner()
	if err != nil {
		return "", 500
	}
	if register {
		if !bytes.Equal(c.binding, s.hash(token)) || s.Check(token) == "" || len(u.keys) >= 16 {
			return "", 403
		}
		cred, err := k.verifier.FinishRegistration(u, c.data, r)
		if err != nil {
			return "", 400
		}
		raw, err := json.Marshal(cred)
		if err != nil {
			return "", 500
		}
		if _, err = s.DB.Exec("INSERT INTO passkey(rp,label,raw_id,credential,created) VALUES(?,?,?,?,unixepoch())", k.rp, c.label, cred.ID, raw); err != nil {
			return "", 409
		}
		return "", 204
	}
	_, cred, err := k.verifier.FinishPasskeyLogin(func(_, handle []byte) (wa.User, error) {
		if !bytes.Equal(handle, u.handle) {
			return nil, errors.New("unknown account")
		}
		return u, nil
	}, c.data, r)
	if err != nil || cred.Authenticator.CloneWarning {
		return "", 401
	}
	raw, err := json.Marshal(cred)
	if err != nil {
		return "", 500
	}
	tx, err := s.DB.Begin()
	if err != nil {
		return "", 500
	}
	defer tx.Rollback()
	res, err := tx.Exec("UPDATE passkey SET credential=? WHERE raw_id=? AND rp=?", raw, cred.ID, k.rp)
	if err != nil {
		return "", 500
	}
	if n, err := res.RowsAffected(); err != nil || n != 1 {
		return "", 401
	}
	return s.issue(tx, device)
}
func (s *Service) RemoveKey(token, password string, id int64) int {
	if !s.mu.TryLock() {
		return 429
	}
	defer s.mu.Unlock()
	if s.keys == nil {
		return 404
	}
	if code := s.verify(token, password); code != 200 {
		return code
	}
	res, err := s.DB.Exec("DELETE FROM passkey WHERE id=? AND rp=?", id, s.keys.rp)
	if err != nil {
		return 500
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return 404
	}
	return 204
}
