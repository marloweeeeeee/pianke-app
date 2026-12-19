package journal

import (
	"bytes"
	"context"
	"errors"
	"mime/multipart"
	"os"
	"testing"
	"time"
)

func tickets(t *testing.T, ids ...string) *multipart.Reader {
	var b bytes.Buffer
	w := multipart.NewWriter(&b)
	for _, id := range ids {
		if err := w.WriteField("staged", id); err != nil {
			t.Fatal(err)
		}
	}
	w.Close()
	return multipart.NewReader(&b, w.Boundary())
}

func TestPrivateStaging(t *testing.T) {
	s := fixture(t)
	st, e := NewStaging(s.Dir)
	if e != nil {
		t.Fatal(e)
	}
	put := func() string {
		id, e := st.Add("a", parts(t, 1))
		if e != nil {
			t.Fatal(e)
		}
		return id
	}
	count := func(n int) {
		t.Helper()
		files, e := os.ReadDir(st.dir)
		if e != nil || len(files) != n {
			t.Fatal(e, len(files), n)
		}
	}
	ctx := context.Background()
	m := Meta{UID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}
	publish := func(owner string, ids ...string) error {
		return s.PublishWithStaging(ctx, m, tickets(t, ids...), st, owner, nil)
	}
	first := put()
	st.Discard("b", first)
	if !errors.Is(publish("b", first), Expired) {
		t.Fatal("cross session")
	}
	count(2)
	st.Discard("a", first)
	count(0)
	second := put()
	if !errors.Is(publish("a", second, first), Expired) {
		t.Fatal("partial batch")
	}
	count(0)
	var n int
	if e = s.DB.QueryRow("SELECT count(*) FROM entry").Scan(&n); e != nil || n != 0 {
		t.Fatal(e, n)
	}
	expired := put()
	st.items[expired].timer.Reset(time.Millisecond)
	for end := time.Now().Add(2 * time.Second); time.Now().Before(end); {
		if files, _ := os.ReadDir(st.dir); len(files) == 0 {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	count(0)
	if !errors.Is(publish("a", expired), Expired) {
		t.Fatal("expired")
	}
	valid := put()
	if e = publish("a", valid); e != nil {
		t.Fatal(e)
	}
	if !errors.Is(publish("a", valid), Expired) {
		t.Fatal("replay")
	}
	count(0)
	put()
	st.Revoke(func(owner string) bool { return owner == "a" })
	count(0)
	put()
	if _, e = NewStaging(s.Dir); e != nil {
		t.Fatal(e)
	}
	count(0)
	if page, e := s.List(ctx, "", ""); e != nil || len(page.Entries) != 1 || len(page.Entries[0].Photos) != 1 {
		t.Fatal("restart lost committed photo", e)
	}
}

func TestUploadCancelID(t *testing.T) {
	s := fixture(t)
	st, err := NewStaging(s.Dir)
	if err != nil {
		t.Fatal(err)
	}
	id := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	ticket, err := st.AddUpload("a", id, parts(t, 1))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = st.AddUpload("a", id, parts(t, 1)); err != Conflict {
		t.Fatal("duplicate ID accepted", err)
	}
	if _, err = st.claim(s.Dir, "a", id); err != Expired {
		t.Fatal("cancel ID used as ticket", err)
	}
	st.Discard("b", id)
	if files, e := os.ReadDir(st.dir); e != nil || len(files) != 2 {
		t.Fatal("cross-session cancellation", e)
	}
	st.Discard("a", id)
	if _, err = st.claim(s.Dir, "a", ticket); err != Expired {
		t.Fatal("cancelled photo claimed", err)
	}
	if files, e := os.ReadDir(st.dir); e != nil || len(files) != 0 {
		t.Fatal("left files", e)
	}
}
