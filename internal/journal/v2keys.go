package journal

import (
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	wa "github.com/go-webauthn/webauthn/webauthn"
	"strings"
)

// Opt-in only for the unchanged relying party. Never import V2 sessions,
// signing secrets or credentials associated with a different hostname.
func (r *V2Report) copyKeys(old *sql.DB, tx *sql.Tx, id int64, rp string) error {
	if rp == "" || r.Passkeys == 0 {
		return nil
	}
	if strings.ContainsAny(rp, "/:@?# ") || strings.ToLower(rp) != rp {
		return errors.New("invalid relying party hostname")
	}
	var raw string
	var basic struct{ SecretKey string }
	if old.QueryRow("SELECT value FROM system_setting WHERE name='BASIC'").Scan(&raw) != nil || json.Unmarshal([]byte(raw), &basic) != nil || basic.SecretKey == "" {
		return errors.New("incompatible passkey settings")
	}
	mac := hmac.New(sha256.New, []byte(basic.SecretKey))
	fmt.Fprintf(mac, "pianke/passkey/%s/%d", rp, id)
	if _, e := tx.Exec("UPDATE profile SET handle=? WHERE id=1", mac.Sum(nil)); e != nil {
		return e
	}
	rows, e := old.Query("SELECT id,label,credential,revision FROM pianke_passkey WHERE owner=? AND rp=?", id, rp)
	if e != nil {
		return e
	}
	defer rows.Close()
	if _, e = tx.Exec("CREATE TABLE v2_key_revision(id TEXT PRIMARY KEY, revision INTEGER NOT NULL) STRICT"); e != nil {
		return e
	}
	for rows.Next() {
		var uid, label string
		var data []byte
		var version int64
		var cred wa.Credential
		if rows.Scan(&uid, &label, &data, &version) != nil || version < 0 || json.Unmarshal(data, &cred) != nil || len(cred.ID) == 0 || len(cred.PublicKey) == 0 || base64.RawURLEncoding.EncodeToString(cred.ID) != uid {
			return errors.New("incompatible passkey")
		}
		if _, e = tx.Exec("INSERT INTO passkey(rp,label,raw_id,credential,created) VALUES(?,?,?,?,unixepoch())", rp, label, cred.ID, data); e != nil {
			return e
		}
		if _, e = tx.Exec("INSERT INTO v2_key_revision VALUES(?,?)", uid, version); e != nil {
			return e
		}
		r.KeysImported++
	}
	if r.KeysImported == 0 {
		return errors.New("no passkey matches this relying party")
	}
	return rows.Err()
}
