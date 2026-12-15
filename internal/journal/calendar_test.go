package journal

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestReaderCalendar(t *testing.T) {
	for date, hours := range map[string]int64{"2024-03-10": 23, "2024-11-03": 25} {
		start, end, err := bounds(date, "America/New_York")
		if err != nil || end-start != hours*3600 {
			t.Fatal(date, err, end-start)
		}
	}
	s := fixture(t)
	ctx := context.Background()
	m := Meta{UID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Body: "一场 雨"}
	if err := s.Publish(ctx, m, parts(t, 1)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec("UPDATE entry SET created_s=?", time.Date(2024, 2, 28, 16, 0, 0, 0, time.UTC).Unix()); err != nil {
		t.Fatal(err)
	}
	a, err := s.Calendar(ctx, "2024-02", "2028-02-29", "Asia/Shanghai")
	if err != nil || a.Counts["2024-02-29"] != 1 || a.Photos != 1 || len(a.Memories) != 1 {
		t.Fatal(err, a)
	}
	for zone, n := range map[string]int{"UTC": 0, "Asia/Shanghai": 1} {
		p, err := s.Search(ctx, "雨 雨 一场", "", false, "2024-02-29", zone)
		if err != nil || len(p.Entries) != n {
			t.Fatal(err, p)
		}
	}
	r := Meta{UID: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", Ref: m.UID, Body: "后来"}
	if err = s.Publish(ctx, r, parts(t, 0)); err != nil {
		t.Fatal(err)
	}
	p, err := s.List(ctx, "后来", "")
	if err != nil || p.Entries[0].Original == nil || p.Entries[0].Original.Body != m.Body || len(p.Entries[0].Original.Photos) != 1 {
		t.Fatal(err, p)
	}
	nested := Meta{UID: "cccccccc-cccc-cccc-cccc-cccccccccccc", Ref: r.UID, Body: "嵌套"}
	if !errors.Is(s.Publish(ctx, nested, parts(t, 0)), Conflict) {
		t.Fatal("nested reference")
	}
	if err = s.Manage(ctx, m.UID, "archive"); err != nil {
		t.Fatal(err)
	}
	nested.Ref = m.UID
	if !errors.Is(s.Publish(ctx, nested, parts(t, 0)), Conflict) {
		t.Fatal("archived reference")
	}
	if err = s.Manage(ctx, m.UID, "delete"); err != nil {
		t.Fatal(err)
	}
	p, err = s.List(ctx, "后来", "")
	if err != nil || !p.Entries[0].Referenced || p.Entries[0].Original != nil {
		t.Fatal(err, p)
	}
}

func BenchmarkDecade(b *testing.B) {
	s := fixture(b)
	_, err := s.DB.Exec(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<36525)
 INSERT INTO entry(uid,created_s,updated_s,body,state,was_reference) SELECT 'e'||n,1451606400+n*8640,1451606400+n*8640,'今天有风。','NORMAL',0 FROM seq`)
	if err != nil {
		b.Fatal(err)
	}
	ctx := context.Background()
	b.Run("calendar", func(b *testing.B) {
		for b.Loop() {
			a, e := s.Calendar(ctx, "2024-02", "2026-01-01", "Asia/Shanghai")
			if e != nil || a.Total != 36525 {
				b.Fatal(e)
			}
		}
	})
	b.Run("searchMiss", func(b *testing.B) {
		for b.Loop() {
			if _, e := s.List(ctx, "雨", ""); e != nil {
				b.Fatal(e)
			}
		}
	})
	b.Run("day", func(b *testing.B) {
		for b.Loop() {
			p, e := s.Search(ctx, "", "", false, "2024-02-29", "Asia/Shanghai")
			if e != nil || len(p.Entries) != 10 {
				b.Fatal(e)
			}
		}
	})
}

func TestCompleteReference(t *testing.T) {
	s := fixture(t)
	ctx := context.Background()
	lat, lon := 0.0, 31.2
	m := Meta{UID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Body: strings.Repeat("雨落下来。", 60) + "\n最后一行", Place: &Place{"河边", &lat, &lon}}
	if err := s.Publish(ctx, m, parts(t, 3)); err != nil {
		t.Fatal(err)
	}
	initial, err := s.List(ctx, "", "")
	if err != nil {
		t.Fatal(err)
	}
	original := initial.Entries[0]
	for i := range 31 {
		r := Meta{UID: fmt.Sprintf("bbbbbbbb-bbbb-bbbb-bbbb-%012d", i), Body: "现在", Ref: m.UID}
		n := 0
		if i == 0 || i == 1 {
			n = 2
		}
		if err = s.Publish(ctx, r, parts(t, n)); err != nil {
			t.Fatal(err)
		}
	}
	if err = s.Manage(ctx, m.UID, "archive"); err != nil {
		t.Fatal(err)
	}
	first, err := s.List(ctx, "现在", "")
	if err != nil || len(first.Entries) != 30 || first.Next == "" {
		t.Fatal(err)
	}
	second, err := s.List(ctx, "现在", first.Next)
	if err != nil || len(second.Entries) != 1 || second.Next != "" {
		t.Fatal(err)
	}
	for i, e := range append(first.Entries, second.Entries...) {
		if e.Original == nil || !reflect.DeepEqual(*e.Original, original) {
			t.Fatalf("source mismatch at %d", i)
		}
		if (i >= 29 && len(e.Photos) != 2) || (i < 29 && len(e.Photos) != 0) {
			t.Fatal("mixed attachments")
		}
	}
	if err = s.Manage(ctx, m.UID, "delete"); err != nil {
		t.Fatal(err)
	}
	page, err := s.List(ctx, "现在", "")
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range page.Entries {
		if e.Original != nil || !e.Referenced {
			t.Fatal("deleted content returned")
		}
	}
}
