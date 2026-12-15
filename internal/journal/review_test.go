package journal

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"
)

func TestCombinedFilters(t *testing.T) {
	s := fixture(t)
	ctx := context.Background()
	const zone = "America/New_York"
	start, end, err := bounds("2024-03-10", zone)
	if err != nil {
		t.Fatal(err)
	}
	zero := 0.0
	for i, stamp := range []int64{start - 1, start, end - 1, end} {
		m := Meta{UID: fmt.Sprintf("10000000-0000-0000-0000-%012d", i), Body: "一场雨 100% Lake", Place: &Place{"西湖_北", &zero, &zero}}
		parts := parts(t, 1)
		if i == 2 {
			parts = voiceParts(t, false, 1)
		}
		if err := s.Publish(ctx, m, parts); err != nil {
			t.Fatal(err)
		}
		if _, err := s.DB.Exec("UPDATE entry SET created_s=? WHERE uid=?", stamp, m.UID); err != nil {
			t.Fatal(err)
		}
	}
	c := Criteria{Query: "lake 一场 100%", From: "2024-03-10", Until: "2024-03-10", Location: "湖_", Zone: zone}
	check := func(n int) {
		t.Helper()
		page, err := s.Find(ctx, c)
		if err != nil || len(page.Entries) != n {
			t.Fatalf("%+v got %d, %v", c, len(page.Entries), err)
		}
	}
	check(2)
	c.Photos = true
	check(1)
	c.Audio = true
	check(0)
	c.Photos = false
	check(1)
	c.Location = "别处"
	check(0)
	c.Location = ""
	c.Audio = false
	c.From = ""
	check(3)
	c.From = "2024-03-11"
	c.Until = ""
	check(1)
	for _, bad := range []Criteria{{From: "2024-02-30", Zone: zone}, {From: "2024-01-02", Until: "2024-01-01", Zone: zone}, {Date: "2024-01-01", Until: "2024-01-01", Zone: zone}, {Until: "2024-01-01", Zone: "Local"}, {EntryUID: "broken"}} {
		if _, err = s.Find(ctx, bad); !errors.Is(err, Invalid) {
			t.Fatal(bad, err)
		}
	}
	if _, err = s.DB.Exec("UPDATE media SET created_s=?", time.Date(2024, 4, 1, 1, 0, 0, 0, time.UTC).Unix()); err != nil {
		t.Fatal(err)
	}
	for z, want := range map[string]int{zone: 3, "UTC": 0} {
		a, err := s.AlbumMonth(ctx, "", "2024-03", z)
		if err != nil || len(a.Items) != want {
			t.Fatal(err, a)
		}
		for _, p := range a.Items {
			page, err := s.Find(ctx, Criteria{EntryUID: p.EntryUID, Archived: p.Archived})
			if err != nil || len(page.Entries) != 1 || page.Entries[0].Photos[0] != p.UID {
				t.Fatal(err, p)
			}
		}
	}
}

// Ten calendar years of synthetic metadata. Measure the same SQLite readers
// as the API, without claiming to benchmark downloads or photo decoding.
func TestTenYears(t *testing.T) {
	s := fixture(t)
	ctx := context.Background()
	_, err := s.DB.Exec(`WITH RECURSIVE ids(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM ids WHERE n<10000)
 INSERT INTO entry(uid,body,place,lat,lon,created_s,updated_s,state,was_reference)
 SELECT printf('10000000-0000-0000-0000-%012d',n),CASE WHEN n%31=0 THEN '初夏 细雨' ELSE '每天一条合成记录' END,'西湖',30,120,
 1483228800+n*31553,1483228800+n*31553,CASE WHEN n%20=0 THEN 'ARCHIVED' ELSE 'NORMAL' END,0 FROM ids;
 INSERT INTO media(uid,entry_id,position,created_s,updated_s,filename,mime,size,sha256,path)
 SELECT 'm'||id,id,0,created_s,updated_s,'sample.png','image/png',100,printf('%064d',id),'m'||id FROM entry WHERE id%3=0;`)
	if err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	page, err := s.List(ctx, "", "")
	if err != nil || len(page.Entries) != 30 {
		t.Fatal(err)
	}
	t.Log("first page", time.Since(start))
	start = time.Now()
	seen := map[string]bool{}
	for {
		for _, entry := range page.Entries {
			if seen[entry.UID] {
				t.Fatal("duplicate")
			}
			seen[entry.UID] = true
		}
		if page.Next == "" {
			break
		}
		page, err = s.List(ctx, "", page.Next)
		if err != nil {
			t.Fatal(err)
		}
	}
	if len(seen) != 9500 {
		t.Fatal(len(seen))
	}
	t.Log("scan 9500 active entries", time.Since(start))
	start = time.Now()
	c := Criteria{Query: "细雨 初夏", Location: "西湖", Photos: true, Zone: "Asia/Shanghai", From: "2017-01-01", Until: "2026-12-31"}
	n := 0
	for {
		p, e := s.Find(ctx, c)
		if e != nil {
			t.Fatal(e)
		}
		n += len(p.Entries)
		if p.Next == "" {
			break
		}
		c.Before = p.Next
	}
	if n != 102 {
		t.Fatal(n)
	}
	t.Log("all 102 combined matches", time.Since(start))
	start = time.Now()
	cal, err := s.Calendar(ctx, "2026-12", "2026-12-14", "Asia/Shanghai")
	if err != nil || cal.Total != 9500 || cal.Photos != 3167 {
		t.Fatal(err, cal)
	}
	t.Log("calendar and memories", time.Since(start))
	start = time.Now()
	album, err := s.AlbumMonth(ctx, "", "2026-12", "Asia/Shanghai")
	if err != nil || len(album.Items) == 0 {
		t.Fatal(err, album)
	}
	t.Log("December album", time.Since(start))
}
