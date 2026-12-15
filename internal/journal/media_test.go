package journal

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"mime/multipart"
	"os"
	"testing"
)

func voiceParts(t *testing.T, bad bool, count int) *multipart.Reader {
	t.Helper()
	var b bytes.Buffer
	w := multipart.NewWriter(&b)
	for range count {
		p, err := w.CreateFormFile("audio", "test.wav")
		if err != nil {
			t.Fatal(err)
		}
		h := make([]byte, 44+32000)
		copy(h, "RIFF")
		copy(h[8:], "WAVEfmt ")
		copy(h[36:], "data")
		for off, n := range map[int]uint32{4: 32036, 16: 16, 20: 65537, 24: 16000, 28: 32000, 32: 16<<16 | 2, 40: 32000} {
			binary.LittleEndian.PutUint32(h[off:], n)
		}
		if bad {
			h[40]++
		}
		if _, err = p.Write(h); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return multipart.NewReader(&b, w.Boundary())
}

func TestAudioAndPlace(t *testing.T) {
	ctx := context.Background()
	s := fixture(t)
	zero, bad := 0.0, 181.0
	m := Meta{UID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Place: &Place{"海面", &zero, &zero}}
	for _, r := range []*multipart.Reader{voiceParts(t, true, 1), voiceParts(t, false, 2), parts(t, 0)} {
		if !errors.Is(s.Publish(ctx, m, r), Invalid) {
			t.Fatal("accepted invalid submission")
		}
	}
	if files, err := os.ReadDir(s.Dir); err != nil || len(files) != 0 {
		t.Fatal("orphaned file", err)
	}
	for _, lon := range []*float64{nil, &bad} {
		m.Place.Lon = lon
		if !errors.Is(s.Publish(ctx, m, voiceParts(t, false, 1)), Invalid) {
			t.Fatal("accepted invalid coordinate")
		}
	}
	m.Place.Lon = &zero
	for range 2 {
		if err := s.Publish(ctx, m, voiceParts(t, false, 1)); err != nil {
			t.Fatal(err)
		}
	}
	m.Place.Name = "changed"
	if !errors.Is(s.Publish(ctx, m, voiceParts(t, false, 1)), Conflict) {
		t.Fatal("changed location on replay")
	}
	m.Place.Name = "海面"
	p, err := s.Filter(ctx, "", "", false, "", "", m.Place)
	if err != nil || len(p.Entries) != 1 || p.Entries[0].Audio == "" || p.Entries[0].Duration != 1000 || len(p.Entries[0].Photos) != 0 {
		t.Fatal(err, p)
	}
	a, err := s.Album(ctx, "")
	if err != nil || len(a.Items) != 0 {
		t.Fatal(err, a)
	}
	m.UID = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
	m.Body = "又来这里"
	if err = s.Publish(ctx, m, parts(t, 0)); err != nil {
		t.Fatal(err)
	}
	f, err := s.Footprints(ctx)
	if err != nil || len(f) != 1 || f[0].Count != 2 {
		t.Fatal(err, f)
	}
}

func TestPinPagination(t *testing.T) {
	s := fixture(t)
	ctx := context.Background()
	for i := 0; i < 35; i++ {
		state, name, lat := "NORMAL", "湖边", 30+i%2
		if i == 32 {
			state = "ARCHIVED"
		}
		if i == 33 {
			name = "同坐标的另一地点"
		}
		if i == 34 {
			lat = 32
		}
		if _, err := s.DB.Exec("INSERT INTO entry(uid,created_s,updated_s,body,state,place,lat,lon,was_reference) VALUES(?,1,1,'记录',?,?,?,120,0)", fmt.Sprintf("pin%d", i), state, name, lat); err != nil {
			t.Fatal(err)
		}
	}
	points, err := s.Footprints(ctx)
	if err != nil || len(points) != 4 {
		t.Fatal(points, err)
	}
	var anchors []string
	for _, p := range points {
		if p.Name == "湖边" && *p.Lat < 32 {
			anchors = append(anchors, p.Anchor)
		}
	}
	c := Criteria{Anchors: anchors}
	n := 0
	for {
		page, err := s.Find(ctx, c)
		if err != nil {
			t.Fatal(err)
		}
		for _, e := range page.Entries {
			if e.UID != fmt.Sprintf("pin%d", 31-n) {
				t.Fatal(n, e.UID)
			}
			n++
		}
		if page.Next == "" {
			break
		}
		c.Before = page.Next
	}
	if n != 32 {
		t.Fatal(n)
	}
	for _, bad := range [][]string{{}, {"!"}} {
		if _, err := s.Find(ctx, Criteria{Anchors: bad}); err != Invalid {
			t.Fatal("invalid group", err)
		}
	}
}
