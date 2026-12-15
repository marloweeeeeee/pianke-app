package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// A fixed upstream per operation. Never forward browser headers, upstream
// error pages, redirects, response metadata or credentials to the other side.
type mapServices struct {
	amap, tdt string
	client    *http.Client
	slots     chan struct{}
}

func mapsFromEnv() *mapServices {
	return &mapServices{os.Getenv("AMAP_WEB_SERVICE_KEY"), os.Getenv("TIANDITU_BROWSER_KEY"), &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}, make(chan struct{}, 8)}
}

var unavailable = errors.New("map unavailable")

func (s *mapServices) get(ctx context.Context, endpoint string, q url.Values) ([]byte, error) {
	select {
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	case <-ctx.Done():
		return nil, unavailable
	}
	req, e := http.NewRequestWithContext(ctx, "GET", endpoint+"?"+q.Encode(), nil)
	if e != nil {
		return nil, unavailable
	}
	res, e := s.client.Do(req)
	if e != nil {
		return nil, unavailable
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, unavailable
	}
	b, e := io.ReadAll(io.LimitReader(res.Body, 2<<20))
	if e != nil || len(b) >= 2<<20 {
		return nil, unavailable
	}
	return b, nil
}
func (s *mapServices) tile(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	layer := q.Get("layer")
	z, e := strconv.Atoi(q.Get("z"))
	x, ex := strconv.Atoi(q.Get("x"))
	y, ey := strconv.Atoi(q.Get("y"))
	if s.tdt == "" || layer != "vec" && layer != "cva" || e != nil || ex != nil || ey != nil || z < 1 || z > 18 || x < 0 || y < 0 || x >= 1<<z || y >= 1<<z {
		w.WriteHeader(400)
		return
	}
	args := url.Values{"tk": {s.tdt}, "SERVICE": {"WMTS"}, "REQUEST": {"GetTile"}, "VERSION": {"1.0.0"}, "STYLE": {"default"}, "FORMAT": {"tiles"}, "TILEMATRIXSET": {"w"}, "LAYER": {layer}, "TILEMATRIX": {strconv.Itoa(z)}, "TILEROW": {strconv.Itoa(y)}, "TILECOL": {strconv.Itoa(x)}}
	b, e := s.get(r.Context(), "https://t0.tianditu.gov.cn/"+layer+"_w/wmts", args)
	mime := http.DetectContentType(b)
	if e != nil || mime != "image/png" && mime != "image/jpeg" && mime != "image/webp" {
		w.WriteHeader(502)
		return
	}
	w.Header().Set("Content-Type", mime)
	w.Write(b)
}

type pointResult struct {
	Name      string  `json:"name"`
	Longitude float64 `json:"longitude"`
	Latitude  float64 `json:"latitude"`
}

func validCoord(x, y float64) bool { return math.Abs(x) <= 180 && math.Abs(y) <= 90 }
func (s *mapServices) places(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Kind, Term string
		Point      []float64
	}
	if s.amap == "" || !parse(http.MaxBytesReader(w, r.Body, 2048), &in) {
		w.WriteHeader(400)
		return
	}
	args := url.Values{"key": {s.amap}, "output": {"JSON"}, "offset": {"10"}, "extensions": {"base"}}
	path := "place/text"
	if in.Kind == "text" {
		if strings.TrimSpace(in.Term) == "" || utf8.RuneCountInString(in.Term) > 80 {
			w.WriteHeader(400)
			return
		}
		args.Set("keywords", in.Term)
	} else {
		if len(in.Point) != 2 || !validCoord(in.Point[0], in.Point[1]) {
			w.WriteHeader(400)
			return
		}
		switch in.Kind {
		case "around":
			path = "place/around"
			args.Set("radius", "1000")
		case "reverse":
			path = "geocode/regeo"
		default:
			w.WriteHeader(400)
			return
		}
		args.Set("location", strconv.FormatFloat(in.Point[0], 'f', 6, 64)+","+strconv.FormatFloat(in.Point[1], 'f', 6, 64))
	}
	b, e := s.get(r.Context(), "https://restapi.amap.com/v3/"+path, args)
	var data struct {
		Status string
		Pois   []struct {
			Name, Location  string
			CityName, PName json.RawMessage
		}
		Regeocode struct {
			Address string `json:"formatted_address"`
		}
	}
	if e != nil || bytes.Contains(b, []byte(s.amap)) || json.Unmarshal(b, &data) != nil || data.Status != "1" {
		w.WriteHeader(502)
		return
	}
	results := []pointResult{}
	if in.Kind == "reverse" && data.Regeocode.Address != "" {
		results = append(results, pointResult{data.Regeocode.Address, in.Point[0], in.Point[1]})
	}
	for _, p := range data.Pois {
		lon, lat, ok := strings.Cut(p.Location, ",")
		x, a := strconv.ParseFloat(lon, 64)
		y, c := strconv.ParseFloat(lat, 64)
		if ok && a == nil && c == nil && validCoord(x, y) && strings.TrimSpace(p.Name) != "" {
			results = append(results, pointResult{placeLabel(p.Name, p.CityName, p.PName), x, y})
		}
		if len(results) == 10 {
			break
		}
	}
	reply(w, results)
}

// AMap may return [] for an unavailable city. Only municipalities can
// safely supply a city from the province field.
func placeLabel(name string, cityName, province json.RawMessage) string {
	name = strings.TrimSpace(name)
	var city string
	if json.Unmarshal(cityName, &city) != nil || strings.TrimSpace(city) == "" {
		if json.Unmarshal(province, &city) != nil {
			return name
		}
		switch city {
		case "北京市", "天津市", "上海市", "重庆市":
		default:
			return name
		}
	}
	city = strings.TrimSpace(city)
	if strings.HasPrefix(name, city) {
		return name
	}
	return city + " · " + name
}
