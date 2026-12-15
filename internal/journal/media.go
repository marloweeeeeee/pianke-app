package journal

import (
	"context"
	"encoding/binary"
	"io"
	"strings"
	"unicode/utf8"
)

// Only the canonical PCM header emitted by our recorder is accepted.
// Duration is calculated from the sample count, never client metadata.
func voiceDuration(r io.Reader, size int64) (int64, error) {
	var h [44]byte
	if _, err := io.ReadFull(r, h[:]); err != nil {
		return 0, Invalid
	}
	le := binary.LittleEndian
	n := size - 44
	if string(h[:4]) != "RIFF" || int64(le.Uint32(h[4:])) != size-8 || string(h[8:16]) != "WAVEfmt " ||
		le.Uint32(h[16:]) != 16 || le.Uint16(h[20:]) != 1 || le.Uint16(h[22:]) != 1 ||
		le.Uint32(h[24:]) != 16000 || le.Uint32(h[28:]) != 32000 || le.Uint16(h[32:]) != 2 || le.Uint16(h[34:]) != 16 ||
		string(h[36:40]) != "data" || int64(le.Uint32(h[40:])) != n || n%2 != 0 || n < 32 || n > 32000*180 {
		return 0, Invalid
	}
	return n / 32, nil
}

type Place struct {
	Name string   `json:"name"`
	Lat  *float64 `json:"latitude"`
	Lon  *float64 `json:"longitude"`
}

func (p Place) valid() bool {
	return strings.TrimSpace(p.Name) != "" && utf8.RuneCountInString(p.Name) <= 80 && p.Lat != nil && p.Lon != nil && *p.Lat >= -90 && *p.Lat <= 90 && *p.Lon >= -180 && *p.Lon <= 180
}

type Footprint struct {
	Anchor string `json:"anchor"`
	Place
	Count int `json:"count"`
}

func (s Store) Footprints(ctx context.Context) ([]Footprint, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT min(uid),place,lat,lon,count(*) FROM entry
 WHERE state='NORMAL' AND place IS NOT NULL GROUP BY place,lat,lon ORDER BY max(created_s) DESC,place,lat,lon`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Footprint{}
	for rows.Next() {
		var f Footprint
		if err = rows.Scan(&f.Anchor, &f.Name, &f.Lat, &f.Lon, &f.Count); err != nil {
			return nil, err
		}
		result = append(result, f)
	}
	return result, rows.Err()
}
