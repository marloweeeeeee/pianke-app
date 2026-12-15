package database

import (
	"database/sql"
	_ "embed"
	"errors"
	_ "modernc.org/sqlite"
	"net/url"
	"path/filepath"
)

//go:embed schema.sql
var schema string

//go:embed account.sql
var account string

func Open(dir string) (*sql.DB, error) {
	path, err := filepath.Abs(filepath.Join(dir, "pianke.db"))
	if err != nil {
		return nil, err
	}
	u := url.URL{Scheme: "file", Path: path}
	db, err := sql.Open("sqlite", u.String()+"?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=synchronous(FULL)&_txlock=immediate")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err = migrate(db); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}
func migrate(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var version int
	if err = tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	switch version {
	case 0:
		var count int
		if err = tx.QueryRow("SELECT count(*) FROM sqlite_master WHERE type='table'").Scan(&count); err != nil {
			return err
		}
		if count != 0 {
			return errors.New("expected empty Pianke database")
		}
		if _, err = tx.Exec(schema); err != nil {
			return err
		}
		fallthrough
	case 1:
		if _, err = tx.Exec("CREATE INDEX media_owner ON media(entry_id,mime); PRAGMA user_version=2"); err != nil {
			return err
		}
		fallthrough
	case 2:
		if _, err = tx.Exec(account); err != nil {
			return err
		}
	case 3:
	default:
		return errors.New("unsupported Pianke schema")
	}
	return tx.Commit()
}
