package httpapi

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type fakeMaps func(*http.Request) (*http.Response, error)

func (f fakeMaps) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestMapProxy(t *testing.T) {
	t.Setenv("AMAP_WEB_SERVICE_KEY", "synthetic-amap")
	t.Setenv("TIANDITU_BROWSER_KEY", "synthetic-tdt")
	s := mapsFromEnv()
	calls := 0
	s.client.Transport = fakeMaps(func(r *http.Request) (*http.Response, error) {
		calls++
		q := r.URL.Query()
		var body string
		if r.Header.Get("Cookie") != "" || r.Header.Get("Authorization") != "" || r.URL.Scheme != "https" {
			t.Fatal("unexpected request")
		}
		switch r.URL.Host {
		case "t0.tianditu.gov.cn":
			if q.Get("tk") != s.tdt || q.Get("TILECOL") != "2" || q.Get("TILEROW") != "1" || q.Get("LAYER") != "vec" {
				t.Fatal("unexpected tile")
			}
			body = "\x89PNG\r\n\x1a\n"
		case "restapi.amap.com":
			if q.Get("key") != s.amap {
				t.Fatal("missing key")
			}
			body = `{"status":"1","pois":[{"name":"湖","cityname":"北京市","location":"116.42,39.9"},{"name":"bad","location":"222,0"}]}`
			if q.Get("keywords") == "fail" {
				body = s.amap
			}
			if r.URL.Path == "/v3/geocode/regeo" {
				body = `{"status":"1","regeocode":{"formatted_address":"城"}}`
			}
		default:
			t.Fatal("untrusted upstream")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	for _, tc := range []struct {
		in   string
		code int
		part string
	}{
		{`{"kind":"text","term":"湖"}`, 200, "北京市 · 湖"},
		{`{"kind":"around","point":[116.42,39.9]}`, 200, "北京市 · 湖"},
		{`{"kind":"reverse","point":[116.42,39.9]}`, 200, "城"},
		{`{"kind":"text","term":"fail"}`, 502, ""},
		{`{"kind":"around","point":[190,30]}`, 400, ""},
		{`{"kind":"text","url":"other"}`, 400, ""},
	} {
		w := httptest.NewRecorder()
		s.places(w, httptest.NewRequest("POST", "/", strings.NewReader(tc.in)))
		if w.Code != tc.code || !strings.Contains(w.Body.String(), tc.part) || strings.Contains(w.Body.String(), s.amap) || strings.Contains(w.Body.String(), "bad") {
			t.Fatal("place or leak", tc.code)
		}
	}
	for i, layer := range []string{"vec", "wrong"} {
		w := httptest.NewRecorder()
		s.tile(w, httptest.NewRequest("GET", "/?layer="+layer+"&x=2&y=1&z=3", nil))
		if i == 0 && (w.Code != 200 || !bytes.HasPrefix(w.Body.Bytes(), []byte{137})) || i == 1 && w.Code != 400 {
			t.Fatal(w.Code)
		}
	}
	if calls != 5 {
		t.Fatal(calls)
	}
}

func TestPlaceLabel(t *testing.T) {
	for _, c := range []struct{ name, city, province, want string }{
		{"书店", `"武汉市"`, `"湖北省"`, "武汉市 · 书店"},
		{"武汉市 · 书店", `"武汉市"`, "", "武汉市 · 书店"},
		{"书店", `[]`, `"上海市"`, "上海市 · 书店"},
		{"书店", `[]`, `"湖北省"`, "书店"},
		{"书店", "", "", "书店"},
	} {
		if got := placeLabel(c.name, []byte(c.city), []byte(c.province)); got != c.want {
			t.Errorf("got %q want %q", got, c.want)
		}
	}
}
