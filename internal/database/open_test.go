package database

import (
	"database/sql"
	"path/filepath"
	"testing"
)

func TestUpgradeAndRejectUnknown(t *testing.T) {
	dir := t.TempDir()
	legacy, err := sql.Open("sqlite", filepath.Join(dir, "pianke.db"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = legacy.Exec(schema + "INSERT INTO entry(uid,created_s,updated_s,body,state,was_reference) VALUES('old',1,1,'原文','NORMAL',0)"); err != nil {
		t.Fatal(err)
	}
	legacy.Close()
	for range 2 {
		db, err := Open(dir)
		if err != nil {
			t.Fatal(err)
		}
		var version int
		var body string
		if err = db.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != 3 {
			t.Fatal(version, err)
		}
		if err = db.QueryRow("SELECT body FROM entry WHERE uid='old'").Scan(&body); err != nil || body != "原文" {
			t.Fatal(body, err)
		}
		db.Close()
	}
	db, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("PRAGMA user_version=99"); err != nil {
		t.Fatal(err)
	}
	db.Close()
	if _, err = Open(dir); err == nil {
		t.Fatal("opened unknown schema")
	}
}
