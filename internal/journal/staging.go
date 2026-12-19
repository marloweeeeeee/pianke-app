package journal

import (
	"crypto/rand"
	"errors"
	"io"
	"mime/multipart"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Staged files are private to a session and never appear in media queries.
// Shared decodeLock serializes decoding. Expiry and discard race only
// with claim, which atomically removes the ticket before moving either file.
type Staging struct {
	mu    sync.Mutex
	dir   string
	items map[string]*staged
}
type staged struct {
	owner    string
	cancelID string
	photo    attachment
	timer    *time.Timer
}

var Expired = errors.New("staged photo unavailable")

func NewStaging(dir string) (*Staging, error) {
	path := filepath.Join(dir, ".pending")
	if err := os.Mkdir(path, 0700); err != nil && !os.IsExist(err) {
		return nil, err
	}
	info, err := os.Lstat(path)
	if err != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 {
		return nil, Invalid
	}
	// The caller holds the exclusive instance lock. No ticket survives restart.
	temporary := regexp.MustCompile(`^([A-Z2-7]{26}(\.thumb)?|\.upload-[0-9]+)$`)
	entries, err := os.ReadDir(path)
	if err != nil {
		return nil, err
	}
	for _, e := range entries {
		if e.Type().IsRegular() && temporary.MatchString(e.Name()) {
			if err = os.Remove(filepath.Join(path, e.Name())); err != nil {
				return nil, err
			}
		}
	}
	return &Staging{dir: path, items: make(map[string]*staged)}, nil
}

// Bound decode memory across direct uploads and background staging.
var decodeLock sync.Mutex

func thumbnail(dir string, p attachment, index int) error {
	decodeLock.Lock()
	defer decodeLock.Unlock()
	path := filepath.Join(dir, p.UID)
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	err = preview(f, path+".thumb", strings.TrimPrefix(p.Mime, "image/"))
	if errors.Is(err, Invalid) {
		return &PhotoError{index, "decode"}
	}
	return err
}

func (s *Staging) Add(owner string, r *multipart.Reader) (string, error) {
	return s.AddUpload(owner, "", r)
}

var uploadID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// Reserve before decoding. A client may cancel by upload ID before it
// receives the server ticket. Only a completed ticket can claim a photo.
func (s *Staging) AddUpload(owner, cancelID string, r *multipart.Reader) (string, error) {
	if cancelID != "" && !uploadID.MatchString(cancelID) {
		return "", Invalid
	}
	ticket := rand.Text()
	item := &staged{owner: owner, cancelID: cancelID}
	s.mu.Lock()
	if len(s.items) >= 18 || owner == "" || cancelID != "" && s.lookup(owner, cancelID) != "" {
		s.mu.Unlock()
		return "", Conflict
	}
	s.items[ticket] = item
	s.mu.Unlock()
	completed := false
	defer func() {
		if !completed {
			s.Discard(owner, ticket)
		}
	}()
	part, err := r.NextPart()
	if err != nil || part.FormName() != "photo" {
		return "", Invalid
	}
	p, err := (Store{Dir: s.dir}).saveAttachment(part, 1)
	if err != nil {
		return "", err
	}
	if _, err = r.NextPart(); err != io.EOF {
		os.Remove(filepath.Join(s.dir, p.UID))
		return "", Invalid
	}
	if err = thumbnail(s.dir, p, 1); err != nil {
		os.Remove(filepath.Join(s.dir, p.UID))
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.items[ticket] != item {
		s.remove(p)
		return "", Expired
	}
	item.photo = p
	completed = true
	item.timer = time.AfterFunc(30*time.Minute, func() { s.Discard(owner, ticket) })
	return ticket, nil
}

func (s *Staging) Revoke(matches func(string) bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for ticket, item := range s.items {
		if matches(item.owner) {
			delete(s.items, ticket)
			if item.timer != nil {
				item.timer.Stop()
				s.remove(item.photo)
			}
		}
	}
}
func (s *Staging) remove(p attachment) {
	path := filepath.Join(s.dir, p.UID)
	os.Remove(path)
	os.Remove(path + ".thumb")
}

// Called under mu. Upload IDs cannot be used as publish tickets.
func (s *Staging) lookup(owner, id string) string {
	for ticket, item := range s.items {
		if item.owner == owner && item.cancelID == id {
			return ticket
		}
	}
	return ""
}
func (s *Staging) take(owner, ticket string, discard bool) *staged {
	s.mu.Lock()
	defer s.mu.Unlock()
	if discard && uploadID.MatchString(ticket) {
		ticket = s.lookup(owner, ticket)
	}
	item := s.items[ticket]
	if item == nil || item.owner != owner || !discard && item.timer == nil {
		return nil
	}
	delete(s.items, ticket)
	if item.timer == nil {
		return nil
	}
	item.timer.Stop()
	return item
}
func (s *Staging) Discard(owner, ticket string) {
	if item := s.take(owner, ticket, true); item != nil {
		s.remove(item.photo)
	}
}
func (s *Staging) claim(dir, owner, ticket string) (attachment, error) {
	item := s.take(owner, ticket, false)
	if item == nil {
		return attachment{}, Expired
	}
	p := item.photo
	src, dst := filepath.Join(s.dir, p.UID), filepath.Join(dir, p.UID)
	if err := os.Rename(src, dst); err != nil {
		os.Remove(src)
		os.Remove(src + ".thumb")
		return attachment{}, err
	}
	if err := os.Rename(src+".thumb", dst+".thumb"); err != nil {
		os.Remove(dst)
		os.Remove(src + ".thumb")
		return attachment{}, err
	}
	return p, nil
}
