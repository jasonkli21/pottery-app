package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	firebase "firebase.google.com/go/v4"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/api/option"
	"image"
	"image/jpeg"
	"net/http/httptest"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"
)

type interruptedStore struct{ storage }

func (b interruptedStore) put(ctx context.Context, k string, data []byte) error {
	if strings.HasSuffix(k, ".jpg") {
		return errors.New("synthetic poster failure")
	}
	return b.storage.put(ctx, k, data)
}
func (b interruptedStore) remove(context.Context, string) error {
	return errors.New("synthetic delete failure")
}

func TestFailClosed(t *testing.T) {
	for _, local := range []bool{false, true} {
		func() {
			t.Setenv("K_SERVICE", "deployed")
			defer func() {
				if recover() == nil {
					t.Fatal("unsafe mode")
				}
			}()
			config(local, "postgresql://localhost/clayday?sslmode=disable")
		}()
	}
}
func TestJournal(t *testing.T) {
	dir := os.Getenv("CLAY_SOCKET")
	if dir == "" {
		t.Skip("run scripts/integration")
	}
	if !regexp.MustCompile("^/tmp/clay[.][A-Za-z0-9]{8}$").MatchString(dir) {
		t.Fatal("unsafe test target")
	}
	db, e := pgxpool.New(context.Background(), "host="+dir+" user=postgres dbname=clayday_test sslmode=disable default_query_exec_mode=describe_exec")
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	now := time.Date(2026, 3, 8, 7, 0, 0, 0, time.UTC)
	asRole := func(name string) *pgxpool.Pool {
		pool, e := pgxpool.New(context.Background(), "host="+dir+" user=clayday_"+name+" dbname=clayday_test sslmode=disable default_query_exec_mode=describe_exec")
		if e != nil {
			t.Fatal(e)
		}
		t.Cleanup(pool.Close)
		return pool
	}
	apiPool, workerPool := asRole("api"), asRole("worker")
	s := server{local: true, db: apiPool, files: disk(t.TempDir()), slots: make(chan struct{}, 1), now: func() time.Time { return now }}
	for _, k := range []string{"ADMISSION", "UPLOAD", "CLIPS", "WEATHER"} {
		t.Setenv(k, "on")
	}
	call := func(user, method, path string, v any, want int) []byte {
		raw, _ := json.Marshal(v)
		mime := "application/json"
		if b, ok := v.([]byte); ok {
			raw = b
			mime = "image/jpeg"
			if len(raw) > 8 && string(raw[4:8]) == "ftyp" {
				mime = "video/mp4"
			}
		}
		r := httptest.NewRequest(method, path, bytes.NewReader(raw))
		r.Header.Set("Authorization", "Bearer "+user)
		r.Header.Set("Content-Type", mime)
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s want %d got %d %.200s", path, want, w.Code, w.Body.String())
		}
		return w.Body.Bytes()
	}
	const alice = "alice"
	const id = "10000000-0000-4000-8000-000000000001"
	const entry = "10000000-0000-4000-8000-000000000002"
	const pic = "10000000-0000-4000-8000-000000000003"
	const vid = "10000000-0000-4000-8000-000000000004"
	const profile = "10000000-0000-4000-8000-000000000005"
	const task = "10000000-0000-4000-8000-000000000006"
	const test = "10000000-0000-4000-8000-000000000007"
	// Fill all but one seat and race two admissions through separate handlers.
	_, e = db.Exec(context.Background(), "insert into account(subject) select 'fixture'||i from generate_series(1,49) i")
	if e != nil {
		t.Fatal(e)
	}
	codes := make(chan int, 2)
	for _, u := range []string{alice, "bob"} {
		go func() {
			r := httptest.NewRequest("GET", "/v1/me", nil)
			r.Header.Set("Authorization", "Bearer "+u)
			w := httptest.NewRecorder()
			s.ServeHTTP(w, r)
			codes <- w.Code
		}()
	}
	if a, b := <-codes, <-codes; !((a == 200 && b == 403) || (a == 403 && b == 200)) {
		t.Fatalf("seat race %d %d", a, b)
	}
	_, e = db.Exec(context.Background(), "delete from account where subject like 'fixture%'")
	if e != nil {
		t.Fatal(e)
	}
	for _, u := range []string{alice, "bob"} {
		call(u, "GET", "/v1/me", nil, 200)
	}
	call("invalid", "GET", "/v1/me", nil, 401)
	mut := func(c change, n int) { call(alice, "POST", "/v1/change", c, n) }
	c := change{Op: id, ID: id, Kind: "piece", Body: fields{"title": "secret", "stage": "Forming"}}
	mut(c, 200)
	mut(c, 200)
	c.Body["stage"] = "Bisque"
	mut(c, 409)
	c.Rev = 1
	c.Op = pic
	mut(c, 200)
	c.Op = vid
	mut(c, 409)
	d := change{Op: entry, ID: entry, Kind: "entry", Parent: id, Body: fields{"note": "hello"}}
	call("bob", "POST", "/v1/change", d, 404)
	mut(d, 200)
	// A failed write must leave no idempotency key behind.
	invalid := change{Op: vid, ID: id, Kind: "piece", Rev: 2, Body: fields{"stage": "wrong", "title": "test"}}
	mut(invalid, 422)
	mut(invalid, 422)
	call(alice, "POST", "/v1/change", M{"owner": "bob"}, 422)
	call(alice, "POST", "/tick", nil, 404)
	call(alice, "GET", "/v1/records?after=bad", nil, 422)
	call(alice, "GET", "/v1/records?after="+id, nil, 200)
	mut(change{Op: test, ID: test, Kind: "test", Parent: id, Body: fields{"title": "Crawl", "outcome": "failure"}}, 200)
	if bytes.Contains(call("bob", "GET", "/v1/export", nil, 200), []byte("secret")) {
		t.Fatal("leak")
	}
	var img bytes.Buffer
	jpeg.Encode(&img, image.NewRGBA(image.Rect(0, 0, 80, 60)), nil)
	path := "/v1/media?id=" + pic + "&target=" + entry
	call("bob", "POST", path, img.Bytes(), 404)
	call(alice, "POST", path, make([]byte, 5000001), 413)
	chunked := httptest.NewRequest("POST", path, bytes.NewReader(make([]byte, 5000001)))
	chunked.ContentLength = -1
	chunked.Header.Set("Content-Type", "image/jpeg")
	chunked.Header.Set("Authorization", "Bearer alice")
	cw := httptest.NewRecorder()
	s.ServeHTTP(cw, chunked)
	if cw.Code != 413 {
		t.Fatal("unbounded stream")
	}
	// Hostile metadata can advertise large dimensions without a large compressed payload.
	huge := bytes.Clone(img.Bytes())
	i := bytes.Index(huge, []byte{0xff, 0xc0})
	if i < 0 {
		t.Fatal("SOF")
	}
	huge[i+5] = 0x70
	call(alice, "POST", "/v1/media?id="+id+"&target="+entry, huge, 422)
	baseStore := s.files
	s.files = interruptedStore{s.files}
	call(alice, "POST", path, img.Bytes(), 503)
	call(alice, "GET", path, nil, 404)
	s.files = baseStore
	replica := s
	replica.slots = make(chan struct{}, 1)
	for _, instance := range []*server{&s, &replica} {
		go func() {
			r := httptest.NewRequest("POST", path, bytes.NewReader(img.Bytes()))
			r.Header.Set("Authorization", "Bearer alice")
			r.Header.Set("Content-Type", "image/jpeg")
			w := httptest.NewRecorder()
			instance.ServeHTTP(w, r)
			codes <- w.Code
		}()
	}
	if a, b := <-codes, <-codes; a != 200 || b != 200 {
		t.Fatalf("upload race %d %d", a, b)
	}
	call(alice, "POST", path, img.Bytes(), 200)
	call(alice, "POST", path, []byte("overwrite"), 409)
	call("bob", "GET", path, nil, 404)
	call(alice, "GET", path+"&thumb=1", nil, 200)
	vpath := "/v1/media?id=" + vid + "&target=" + entry
	badPath := "/v1/media?id=" + task + "&target=" + entry
	call(alice, "POST", badPath, []byte("not a jpeg"), 422)
	_, e = db.Exec(context.Background(), "update asset set cleanup=now() where status='pending'")
	if e != nil {
		t.Fatal(e)
	}
	s.worker = true
	s.db = workerPool
	call("", "POST", "/tick", nil, 200)
	s.worker = false
	s.db = apiPool
	out := dir + "/test.mp4"
	if b, e := exec.Command("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=red:size=160x120:duration=1", "-c:v", "libx264", out).CombinedOutput(); e != nil {
		t.Fatal(string(b), e)
	}
	long := dir + "/long.mp4"
	if b, e := exec.Command("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=red:size=160x120:duration=31:rate=1", "-c:v", "libx264", long).CombinedOutput(); e != nil {
		t.Fatal(string(b), e)
	}
	invalidVideo, _ := os.ReadFile(long)
	call(alice, "POST", badPath, invalidVideo, 422)
	video, _ := os.ReadFile(out)
	call(alice, "POST", vpath, video, 200)
	call(alice, "GET", vpath, nil, 200)
	_, e = db.Exec(context.Background(), "update asset set bytes=99000000 where status='trash'")
	if e != nil {
		t.Fatal(e)
	}
	call(alice, "POST", "/v1/media?id="+profile+"&target="+entry, img.Bytes(), 507)
	call(alice, "GET", "/v1/export", nil, 200)
	mut(change{Op: profile, ID: profile, Kind: "profile", Body: fields{"zone": "America/New_York", "lat": "41", "lon": "-74", "push": "yes"}}, 200)
	call(alice, "GET", "/v1/weather", nil, 200)
	for range 9 {
		call(alice, "GET", "/v1/weather", nil, 200)
	}
	call(alice, "GET", "/v1/weather", nil, 429)
	for _, token := range []string{"good", "dead", "down"} {
		call(alice, "POST", "/v1/device", M{"token": "ExpoPushToken[" + token + "]"}, 200)
	}
	mut(change{Op: task, ID: task, Kind: "task", Parent: id, Body: fields{"title": "look", "status": "open", "due": "2026-03-08T03:00:00-04:00", "zone": "America/New_York"}}, 200)
	s.worker = true
	s.db = workerPool
	tick := func() { call("", "POST", "/tick", nil, 200) }
	var wg sync.WaitGroup
	for range 2 {
		wg.Go(tick)
	}
	wg.Wait()
	now = now.Add(time.Hour)
	tick()
	var n int
	assertN := func(sql string, want int) {
		t.Helper()
		if e := db.QueryRow(context.Background(), sql).Scan(&n); e != nil || n != want {
			t.Fatalf("%s %d %v", sql, n, e)
		}
	}
	assertN("select count(*) from delivery where state='received'", 1)
	assertN("select count(*) from delivery where state='retry'", 1)
	s.worker = false
	s.db = apiPool
	mut(change{Op: "10000000-0000-4000-8000-000000000099", ID: task, Rev: 1, Kind: "task", Parent: id, Body: fields{"title": "look", "status": "done", "due": "2026-03-08T03:00:00-04:00", "zone": "America/New_York"}}, 200)
	assertN("select count(*) from delivery", 0)
	assertN("select count(*) from record where kind='entry'", 3)
	call(alice, "GET", "/v1/records", nil, 200)
	mut(change{Op: "10000000-0000-4000-8000-000000000008", ID: id, Kind: "piece", Rev: 2, Delete: true}, 200)
	assertN("select count(*) from record where kind='test' and parent is null", 1)
	call(alice, "GET", path, nil, 404)
	call(alice, "DELETE", "/v1/me", nil, 200)
	call(alice, "GET", "/v1/me", nil, 403)
	s.worker = true
	s.db = workerPool
	s.files = interruptedStore{baseStore}
	tick()
	assertN("select count(*) from account where state='deleting'", 1)
	s.files = baseStore
	if _, e = db.Exec(context.Background(), "update asset set cleanup=now()"); e != nil {
		t.Fatal(e)
	}
	tick()
	assertN("select count(*) from asset", 0)
	assertN("select count(*) from account", 1)
	s.worker = false
	s.db = apiPool
	api := httptest.NewServer(&s)
	defer api.Close()
	if err := os.WriteFile(dir+"/photo.jpg", img.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	if b, e := exec.Command("node", "../../apps/mobile/test/journey.mjs", api.URL, dir).CombinedOutput(); e != nil {
		t.Fatalf("client: %s %v", b, e)
	}
}

func TestHostedAuth(t *testing.T) {
	t.Setenv("FIREBASE_AUTH_EMULATOR_HOST", "")
	ctx := context.Background()
	app, e := firebase.NewApp(ctx, &firebase.Config{ProjectID: "fixture"}, option.WithoutAuthentication())
	if e != nil {
		t.Fatal(e)
	}
	client, e := app.Auth(ctx)
	if e != nil {
		t.Fatal(e)
	}
	s := server{auth: client, now: time.Now}
	enc := func(m M) string { v, _ := json.Marshal(m); return base64.RawURLEncoding.EncodeToString(v) }
	for _, aud := range []string{"wrong", "fixture"} {
		exp := time.Now().Add(time.Hour)
		if aud == "fixture" {
			exp = time.Now().Add(-time.Hour)
		}
		token := enc(M{"kid": "synthetic", "alg": "RS256"}) + "." + enc(M{"sub": "alice", "aud": aud, "exp": exp.Unix(), "iat": time.Now().Add(-2 * time.Hour).Unix(), "iss": "https://securetoken.google.com/fixture"}) + ".AA"
		r := httptest.NewRequest("GET", "/v1/me", nil)
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if w.Code != 401 {
			t.Errorf("invalid token got %d", w.Code)
		}
	}
}
func TestDatabaseConfig(t *testing.T) {
	config(true, "postgresql://local@127.0.0.1:55439/clayday?sslmode=disable")
	config(false, "postgresql://test@fixture-pooler.region.neon.tech/clayday?sslmode=verify-full")
	t.Setenv("FIREBASE_AUTH_EMULATOR_HOST", "localhost:9099")
	defer func() {
		if recover() == nil {
			t.Fatal("hosted emulator allowed")
		}
	}()
	config(false, "postgresql://test@fixture-pooler.region.neon.tech/clayday?sslmode=verify-full")
}
