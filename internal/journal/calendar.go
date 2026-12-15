package journal

import (
	"context"
	"time"
)

// Civil days follow the reader's zone. Never assume a day is 86400 seconds.
func bounds(date, zone string) (int64, int64, error) {
	if zone == "" || zone == "Local" || len(zone) > 100 {
		return 0, 0, Invalid
	}
	loc, err := time.LoadLocation(zone)
	if err != nil {
		return 0, 0, Invalid
	}
	d, err := time.Parse(time.DateOnly, date)
	if err != nil {
		return 0, 0, Invalid
	}
	midnight := func(d time.Time) int64 {
		y, m, day := d.Date()
		t := time.Date(y, m, day, 0, 0, 0, 0, loc)
		if t.Format(time.DateOnly) < d.Format(time.DateOnly) {
			_, end := t.ZoneBounds()
			return end.Unix()
		}
		return t.Unix()
	}
	return midnight(d), midnight(d.AddDate(0, 0, 1)), nil
}

type Summary struct {
	Counts   map[string]int `json:"counts"`
	Days     int            `json:"days"`
	Total    int            `json:"total"`
	Photos   int            `json:"photos"`
	Memories []Memory       `json:"memories"`
}
type Memory struct {
	Date  string `json:"date"`
	Text  string `json:"text"`
	Photo string `json:"photo"`
}

func (s Store) Calendar(ctx context.Context, month, today, zone string) (Summary, error) {
	a := Summary{Counts: map[string]int{}, Memories: []Memory{}}
	if _, err := time.Parse("2006-01", month); err != nil {
		return a, Invalid
	}
	if _, _, err := bounds(today, zone); err != nil {
		return a, err
	}
	loc, _ := time.LoadLocation(zone)
	rows, err := s.DB.QueryContext(ctx, "SELECT created_s,id FROM entry WHERE state='NORMAL' ORDER BY created_s DESC,id DESC")
	if err != nil {
		return a, err
	}
	dates := map[string]bool{}
	var ids []int64
	for rows.Next() {
		var ts, id int64
		if err = rows.Scan(&ts, &id); err != nil {
			rows.Close()
			return a, err
		}
		date := time.Unix(ts, 0).In(loc).Format(time.DateOnly)
		dates[date] = true
		a.Total++
		if date[:7] == month {
			a.Counts[date]++
		}
		if len(ids) < 6 && date < today && date[5:] == today[5:] {
			ids = append(ids, id)
		}
	}
	if err = rows.Err(); err != nil {
		return a, err
	}
	a.Days = len(dates)
	if err = s.DB.QueryRowContext(ctx, "SELECT count(*) FROM media m JOIN entry e ON m.entry_id=e.id WHERE e.state='NORMAL' AND m.mime LIKE 'image/%'").Scan(&a.Photos); err != nil {
		return a, err
	}
	for _, id := range ids {
		var m Memory
		var ts int64
		err = s.DB.QueryRowContext(ctx, "SELECT e.created_s,CASE WHEN e.body='' AND p.mime LIKE 'audio/%' THEN '一段录音' ELSE substr(e.body,1,100) END,CASE WHEN p.mime LIKE 'image/%' THEN p.uid ELSE '' END FROM entry e LEFT JOIN media p ON e.id=p.entry_id AND p.position=0 WHERE e.id=? AND e.state='NORMAL'", id).Scan(&ts, &m.Text, &m.Photo)
		if err != nil {
			return a, err
		}
		m.Date = time.Unix(ts, 0).In(loc).Format(time.DateOnly)
		a.Memories = append(a.Memories, m)
	}
	return a, nil
}
