package journal

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"os"
	"path/filepath"
	"time"
)

var Missing = errors.New("entry not found")

// Manage has no update path for finalized text, ordering or creation time.
func (s Store) Manage(ctx context.Context, uid, action string) error {
	if !objectID.MatchString(uid) {
		return Invalid
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var id int64
	var state string
	err = tx.QueryRow("SELECT id,state FROM entry WHERE uid=?", uid).Scan(&id, &state)
	if errors.Is(err, sql.ErrNoRows) {
		return Missing
	}
	if err != nil {
		return err
	}
	var paths []string
	switch action {
	case "archive", "restore":
		target := "ARCHIVED"
		if action == "restore" {
			target = "NORMAL"
		}
		if target == state {
			return Conflict
		}
		_, err = tx.Exec("UPDATE entry SET state=?,updated_s=? WHERE id=?", target, time.Now().Unix(), id)
	case "delete":
		rows, e := tx.Query("SELECT path FROM media WHERE entry_id=?", id)
		if e != nil {
			return e
		}
		defer rows.Close()
		for rows.Next() {
			var path string
			if e = rows.Scan(&path); e != nil {
				return e
			}
			if !filepath.IsLocal(path) || filepath.Base(path) != path || path == "." {
				return Invalid
			}
			paths = append(paths, path)
		}
		if e = rows.Err(); e != nil {
			return e
		}
		_, err = tx.Exec("DELETE FROM entry WHERE id=?", id)
	default:
		return Invalid
	}
	if err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	// Reads require a live database row. Reclaim bytes only after revoking access.
	for _, path := range paths {
		for _, suffix := range []string{"", ".thumb"} {
			if e := os.Remove(filepath.Join(s.Dir, path+suffix)); e != nil && !os.IsNotExist(e) {
				log.Print("media cleanup incomplete")
			}
		}
	}
	return nil
}

type Picture struct {
	EntryUID string `json:"entryUid"`
	Archived bool   `json:"archived"`
	UID      string `json:"uid"`
	Created  int64  `json:"created"`
}
type AlbumPage struct {
	Items []Picture `json:"items"`
	Next  string    `json:"next"`
}

// Album ordering is independent from the user's in-entry arrangement.
func (s Store) Album(ctx context.Context, before string) (AlbumPage, error) {
	return s.AlbumMonth(ctx, before, "", "")
}
func (s Store) AlbumMonth(ctx context.Context, before, month, zone string) (AlbumPage, error) {
	page := AlbumPage{Items: []Picture{}}
	query := "SELECT m.id,m.uid,m.created_s,e.uid,e.state='ARCHIVED' FROM media m JOIN entry e ON e.id=m.entry_id WHERE m.mime LIKE 'image/%'"
	var args []any
	if month != "" {
		d, err := time.Parse("2006-01", month)
		if err != nil {
			return page, Invalid
		}
		start, _, err := bounds(month+"-01", zone)
		if err != nil {
			return page, err
		}
		end, _, err := bounds(d.AddDate(0, 1, 0).Format(time.DateOnly), zone)
		if err != nil {
			return page, err
		}
		query += " AND m.created_s>=? AND m.created_s<?"
		args = append(args, start, end)
	}
	if before != "" {
		t, id, err := cursor(before)
		if err != nil {
			return page, err
		}
		query += " AND (m.created_s,m.id)<(?,?)"
		args = append(args, t, id)
	}
	rows, err := s.DB.QueryContext(ctx, query+" ORDER BY m.created_s DESC,m.id DESC LIMIT 51", args...)
	if err != nil {
		return page, err
	}
	defer rows.Close()
	var last int64
	for rows.Next() {
		if len(page.Items) == 50 {
			page.Next = encodeCursor(page.Items[49].Created, last)
			break
		}
		var p Picture
		if err = rows.Scan(&last, &p.UID, &p.Created, &p.EntryUID, &p.Archived); err != nil {
			return page, err
		}
		page.Items = append(page.Items, p)
	}
	return page, rows.Err()
}
