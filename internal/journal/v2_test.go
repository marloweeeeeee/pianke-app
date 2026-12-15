package journal

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"fmt"
	"github.com/marloweeeeeee/pianke-app/internal/database"
	"golang.org/x/crypto/bcrypt"
	"image"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"testing/fstest"
)

func legacyFixture(t *testing.T) V2Options {
	t.Helper()
	root := t.TempDir()
	o := V2Options{Source: filepath.Join(root, "frozen.db"), Target: filepath.Join(root, "new"), Root: root, Prefix: "/old/data", Name: "fixture", Password: "long-synthetic-password"}
	db, e := sql.Open("sqlite", o.Source)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	run := func(q string, args ...any) {
		t.Helper()
		if _, e := db.Exec(q, args...); e != nil {
			t.Fatal(e)
		}
	}
	run(`CREATE TABLE user(id,username,role,row_status,password_hash,nickname,email,description,avatar_url);
 CREATE TABLE user_setting(user_id,key,value);
 CREATE TABLE pianke_passkey(owner,rp,id,label,credential,revision);
 CREATE TABLE system_setting(name,value);
 INSERT INTO system_setting VALUES('BASIC','{"secretKey":"synthetic-key-only"}');
 CREATE TABLE memo(id,uid,creator_id,created_ts,updated_ts,row_status,content,payload,visibility,pinned,space_id);
 CREATE TABLE memo_relation(memo_id,related_memo_id,type);
 CREATE TABLE attachment(id,uid,creator_id,created_ts,updated_ts,filename,type,size,memo_id,storage_type,reference,payload,blob);
 INSERT INTO user_setting VALUES(7,'GENERAL','{"theme":"dark"}');
 INSERT INTO pianke_passkey VALUES(7,'fixture.invalid','AQID','test','{"id":"AQID","publicKey":"BAUG"}',3);
 INSERT INTO memo_relation VALUES(52,1,'REFERENCE');`)
	hash, e := bcrypt.GenerateFromPassword([]byte(o.Password), bcrypt.MinCost)
	if e != nil {
		t.Fatal(e)
	}
	run("INSERT INTO user VALUES(7,?,'ADMIN','NORMAL',?,'小白','example@example.invalid','test','')", o.Name, string(hash))
	for i := 1; i <= 52; i++ {
		payload, state := "{}", "NORMAL"
		if i == 1 {
			payload = `{"location":{"latitude":31.123456789,"longitude":121.5,"placeholder":"测试"}}`
		}
		if i == 3 {
			state = "ARCHIVED"
		}
		run("INSERT INTO memo VALUES(?,?,7,1600000000,1600000001,?,?,?,'PRIVATE',0,NULL)", i, fmt.Sprintf("old_%d", i), state, fmt.Sprintf("正文 %d", i), payload)
	}
	var b bytes.Buffer
	if e = png.Encode(&b, image.NewGray(image.Rect(0, 0, 10, 8))); e != nil {
		t.Fatal(e)
	}
	if e = os.WriteFile(filepath.Join(root, "local.png"), b.Bytes(), 0600); e != nil {
		t.Fatal(e)
	}
	for i := 1; i <= 20; i++ {
		storage, ref, blob := "", "", b.Bytes()
		if i%2 == 0 {
			storage, ref, blob = "LOCAL", "/old/data/local.png", nil
		}
		run("INSERT INTO attachment VALUES(?,?,7,1600000000,?,'same.png','image/png',?,?,?,?, '{}',?)", i, fmt.Sprintf("media_%d", i), 1600000000+i, b.Len(), (i+1)/2, storage, ref, blob)
	}
	return o
}
func TestV2RoundTrip(t *testing.T) {
	o := legacyFixture(t)
	src, _ := os.ReadFile(o.Source)
	o.Dry = true
	report, e := ImportV2(o)
	if e != nil || report.Published || !report.Verified || report.Entries != 52 || report.Attachments != 20 || report.References != 1 || report.Places != 1 || report.Archived != 1 || report.Passkeys != 1 {
		t.Fatal(report, e)
	}
	if _, e = os.Stat(o.Target); !os.IsNotExist(e) {
		t.Fatal("unexpected volume")
	}
	o.Dry = false
	o.RP = "fixture.invalid"
	r, e := ImportV2(o)
	if e != nil || !r.Published || r.KeysImported != 1 {
		t.Fatal(r, e)
	}
	if _, err := ImportV2(o); err == nil {
		t.Fatal("overwrote volume")
	}
	after, _ := os.ReadFile(o.Source)
	if sha256.Sum256(src) != sha256.Sum256(after) {
		t.Fatal("modified snapshot")
	}
	db, e := database.Open(o.Target)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	var check int
	if e = db.QueryRow(`SELECT count(*) FROM entry e JOIN media m ON e.id=m.entry_id WHERE e.uid='old_1' AND e.lat=31.123456789 AND m.position=0 AND m.uid='media_2' AND (SELECT theme FROM profile)='dark' AND (SELECT count(*) FROM session)=0`).Scan(&check); e != nil || check != 1 {
		t.Fatal(check, e)
	}
	s := Store{DB: db, Dir: filepath.Join(o.Target, "objects")}
	page, e := s.Find(context.Background(), Criteria{EntryUID: "old_52"})
	if e != nil || len(page.Entries) != 1 || page.Entries[0].Original == nil || page.Entries[0].Original.UID != "old_1" {
		t.Fatal(page, e)
	}
	path := o.Target + ".zip"
	f, e := os.Create(path)
	if e != nil {
		t.Fatal(e)
	}
	if e = s.Export(context.Background(), f, fstest.MapFS{"assets/land.json": {Data: []byte("{}")}}, "test"); e != nil {
		t.Fatal(e)
	}
	f.Close()
	if e = Import(path, o.Target+"2", o.Name, o.Password, false); e != nil {
		t.Fatal(e)
	}
}
func TestV2FailClosed(t *testing.T) {
	o := legacyFixture(t)
	wrong := o
	wrong.Password = "wrong"
	if _, e := ImportV2(wrong); e == nil {
		t.Fatal("password")
	}
	o.Dry = true
	for _, change := range []string{`INSERT INTO user_setting VALUES(7,'TAGS','{"sample":{"blurContent":true}}')`, "DELETE FROM user_setting WHERE key='TAGS';UPDATE attachment SET reference='/other/path' WHERE id=2", "UPDATE attachment SET reference='/old/data/local.png';UPDATE memo SET visibility='PUBLIC' WHERE id=1", "UPDATE memo SET visibility='PRIVATE';INSERT INTO memo_relation VALUES(1,52,'REFERENCE')", "DELETE FROM memo_relation;UPDATE attachment SET size=9 WHERE id=2", "INSERT INTO user SELECT * FROM user"} {
		db, _ := sql.Open("sqlite", o.Source)
		_, err := db.Exec(change)
		db.Close()
		if err != nil {
			t.Fatal(err)
		}
		if r, e := ImportV2(o); e == nil || r.Verified {
			t.Fatal(change, r)
		}
	}
	if _, e := os.Stat(o.Target); !os.IsNotExist(e) {
		t.Fatal("partial target")
	}
}
func TestV2Audio(t *testing.T) {
	if _, e := exec.LookPath("ffmpeg"); e != nil {
		t.Skip("ffmpeg unavailable")
	}
	for _, m := range []string{"webm", "ogg", "mp4"} {
		f := filepath.Join(t.TempDir(), "tone."+m)
		if e := exec.Command("ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "sine=duration=1", f).Run(); e != nil {
			t.Fatal(e)
		}
		in, e := os.Open(f)
		if e != nil {
			t.Fatal(e)
		}
		d, e := probeStream(in, "audio/"+m)
		in.Close()
		if e != nil || d < 900 || d > 1100 {
			t.Fatal(m, d, e)
		}
	}
}
func TestV2Placeholder(t *testing.T) {
	names := map[string]string{"photo": "a.png"}
	token := "![a](/file/attachments/photo)"
	if displayBody(token, names) != "" {
		t.Fatal("placeholder")
	}
	for _, s := range []string{token + "\n正文", token + "\n" + token, "![b](/file/attachments/photo)", "![a](/file/attachments/other)"} {
		if displayBody(s, names) != s {
			t.Fatal("literal changed")
		}
	}
}

func TestV2MotionAndRecordingRestore(t *testing.T) {
	if _, e := exec.LookPath("ffmpeg"); e != nil {
		t.Skip("ffmpeg unavailable")
	}
	o := legacyFixture(t)
	old, e := sql.Open("sqlite", o.Source)
	if e != nil {
		t.Fatal(e)
	}
	defer old.Close()
	if _, e = old.Exec(`UPDATE attachment SET payload='{"motionMedia":{"family":"APPLE_LIVE_PHOTO","role":"STILL","groupId":"g"}}' WHERE id=1`); e != nil {
		t.Fatal(e)
	}
	for n, tc := range []struct{ mime, name, input, payload string }{
		{"video/quicktime", "test.mov", "color=blue:s=64x64:d=1", `{"motionMedia":{"family":"APPLE_LIVE_PHOTO","role":"VIDEO","groupId":"g"}}`},
		{"audio/webm", "test.webm", "sine=duration=1", "{}"},
	} {
		path := filepath.Join(o.Root, tc.name)
		args := []string{"-v", "error", "-f", "lavfi", "-i", tc.input}
		if n == 0 {
			args = append(args, "-movflags", "+faststart")
		}
		if e = exec.Command("ffmpeg", append(args, path)...).Run(); e != nil {
			t.Fatal(e)
		}
		data, e := os.ReadFile(path)
		if e != nil {
			t.Fatal(e)
		}
		if _, e = old.Exec("INSERT INTO attachment VALUES(?,?,7,1600000000,1600000000,?,?,?,1,'','',?,?)", 21+n, tc.name[:4]+fmt.Sprint(n), tc.name, tc.mime, len(data), tc.payload, data); e != nil {
			t.Fatal(e)
		}
	}
	old.Close()
	r, e := ImportV2(o)
	if e != nil || r.Videos != 1 || r.Audio != 1 {
		t.Fatal(r, e)
	}
	db, e := database.Open(o.Target)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	s := Store{DB: db, Dir: filepath.Join(o.Target, "objects")}
	page, e := s.Find(context.Background(), Criteria{EntryUID: "old_1"})
	if e != nil || len(page.Entries) != 1 || len(page.Entries[0].Videos) != 1 || page.Entries[0].Audio == "" || len(page.Entries[0].Photos) != 2 {
		t.Fatal(page, e)
	}
	f, e := os.Create(o.Target + ".zip")
	if e != nil {
		t.Fatal(e)
	}
	if e = s.Export(context.Background(), f, fstest.MapFS{"assets/land.json": {Data: []byte("{}")}}, "test"); e != nil {
		t.Fatal(e)
	}
	f.Close()
	if e = Import(f.Name(), o.Target+"2", o.Name, o.Password, false); e != nil {
		t.Fatal(e)
	}
}
