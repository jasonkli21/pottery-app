package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http/httptest"
	"sort"
	"strings"
	"testing"
	"time"
)

func exerciseCommunity(t *testing.T, s *server, mod *pgxpool.Pool, call func(string, string, string, any, int) []byte, piece, entry, pic, vid string, img []byte, restoreHash func()) string {
	ctx := context.Background()
	const base = "/v1/community/"
	n := 0
	send := func(user string, c M, status int) {
		t.Helper()
		n++
		if c["op"] == nil {
			c["op"] = fmt.Sprintf("90000000-0000-4000-8000-%012d", n)
		}
		call(user, "POST", base+"change", c, status)
	}
	read := func(user, view string) string {
		t.Helper()
		return string(call(user, "POST", base+"query", M{"view": view}, 200))
	}
	decide := func(id string, rev int, action string) {
		t.Helper()
		if _, e := mod.Exec(ctx, "select decide(gen_random_uuid(),$1,$2,$3,'checked')", id, rev, action); e != nil {
			t.Fatal(e)
		}
	}
	find := func(kind, handle string) string {
		t.Helper()
		var id string
		if e := mod.QueryRow(ctx, "select id from review_queue where kind=$1 and coalesce(handle,'')=$2 order by changed desc limit 1", kind, handle).Scan(&id); e != nil {
			t.Fatal(e)
		}
		return id
	}
	if _, e := mod.Exec(ctx, "select * from record"); e == nil {
		t.Fatal("moderator private access")
	}
	if _, e := s.db.Exec(ctx, "select decide(gen_random_uuid(),gen_random_uuid(),1,'approve','ok')"); e == nil {
		t.Fatal("api moderator access")
	}
	for _, key := range []string{"COMMUNITY", "SOCIAL_WRITE", "PUBLISH", "MODERATION", "SOCIAL_CLIPS"} {
		t.Setenv(key, "on")
	}
	call("invalid", "POST", base+"query", M{"view": "explore"}, 401)
	call("alice", "POST", base+"query", M{"view": "explore", "before": "-2"}, 422)
	for _, user := range []string{"alice", "bob"} {
		c := M{"action": "profile", "rev": 0, "handle": user, "snapshot": M{"bio": "Wheel"}}
		send(user, c, 404)
		send(user, M{"action": "terms", "terms": 1, "rev": 0}, 200)
		send(user, M{"action": "profile", "handle": "Admin", "rev": 0, "snapshot": M{}}, 422)
		if user == "bob" {
			send(user, M{"action": "profile", "handle": "ALICE", "rev": 0, "snapshot": M{}}, 409)
		}
		send(user, c, 200)
		decide(find("profile", user), 1, "approve")
	}
	a := find("profile", "alice")
	send("alice", M{"action": "post", "rev": 0, "snapshot": M{"caption": "https://invalid"}}, 422)
	create := func(id string) M {
		return M{"action": "post", "rev": 0, "snapshot": M{"caption": "Foot ring", "technique": "Wheel"}, "sources": []M{{"id": piece, "rev": 2}, {"id": entry, "rev": 1, "media": []string{id}}}}
	}
	send("bob", create(pic), 404)
	send("alice", create(pic), 404)
	restoreHash()
	badCover := create(pic)
	badCover["cover"] = vid
	send("alice", badCover, 422)
	t.Setenv("SOCIAL_CLIPS", "off")
	send("alice", create(vid), 422)
	t.Setenv("SOCIAL_CLIPS", "on")
	t.Setenv("PUBLISH", "off")
	send("alice", create(pic), 403)
	t.Setenv("PUBLISH", "on")
	send("alice", M{"action": "post", "rev": 0, "snapshot": M{"caption": "Test", "note": "Secret"}}, 422)
	send("alice", M{"action": "post", "rev": 0, "snapshot": M{"caption": "Test"}, "sources": []M{{"id": piece, "rev": 1}}}, 404)
	c := create(vid)
	send("alice", c, 200)
	id := find("post", "")
	var ok bool
	if e := mod.QueryRow(ctx, "select video and length(content_hash)=32 from take_preview((select (media->0->>'id')::uuid from review_queue where id=$1))", id).Scan(&ok); e != nil || !ok {
		t.Fatal("review media", e)
	}
	decide(id, 1, "approve")
	var file string
	getFile := func() {
		t.Helper()
		var page struct {
			Items []struct{ Media []struct{ ID string } }
		}
		if json.Unmarshal([]byte(read("bob", "explore")), &page) != nil || len(page.Items) != 1 || len(page.Items[0].Media) != 1 {
			t.Fatal("missing publication")
		}
		file = page.Items[0].Media[0].ID
	}
	getFile()
	call("bob", "GET", base+"media?id="+file, nil, 200)
	call("bob", "GET", base+"media?id="+file+"&thumb=1", nil, 200)
	send("alice", M{"action": "delete", "id": id, "rev": 2}, 200)
	call("bob", "GET", base+"media?id="+file, nil, 404)
	stage := base + "stage?id=82000000-0000-4000-8000-000000000000"
	call("alice", "POST", stage, img, 200)
	send("alice", M{"action": "post", "rev": 0, "snapshot": M{"caption": "Independent"}, "uploads": []string{strings.Split(stage, "=")[1]}}, 200)
	standalone := find("post", "")
	// A withdrawal and approval at the same revision have a single winner.
	outcome := make(chan error, 1)
	go func() {
		_, e := mod.Exec(ctx, "select decide(gen_random_uuid(),$1,1,'approve','checked')", standalone)
		outcome <- e
	}()
	body, _ := json.Marshal(M{"op": "88000000-0000-4000-8000-000000000000", "rev": 1, "action": "withdraw", "id": standalone})
	req := httptest.NewRequest("POST", base+"change", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer alice")
	res := httptest.NewRecorder()
	s.ServeHTTP(res, req)
	if e := <-outcome; e == nil {
		if res.Code != 409 {
			t.Fatal("approval did not invalidate withdrawal")
		}
		send("alice", M{"action": "withdraw", "rev": 2, "id": standalone}, 200)
		send("alice", M{"action": "delete", "rev": 3, "id": standalone}, 200)
	} else {
		if res.Code != 200 {
			t.Fatal("withdrawal and review both failed")
		}
		send("alice", M{"action": "delete", "rev": 2, "id": standalone}, 200)
	}
	if _, e := mod.Exec(ctx, "select decide(gen_random_uuid(),$1,1,'approve','checked')", standalone); e == nil {
		t.Fatal("approval after deletion")
	}
	c = create(pic)
	c["cover"] = pic
	send("alice", c, 200)
	send("alice", c, 200)
	if strings.Contains(read("bob", "explore"), "Foot ring") {
		t.Fatal("unreviewed")
	}
	id = find("post", "")
	decide(id, 1, "approve")
	getFile()
	path := base + "media?id=" + file
	call("bob", "GET", path, nil, 200)
	baseStore := s.files
	s.files = corruptStore{s.files}
	call("bob", "GET", path+"&thumb=1", nil, 503)
	s.files = baseStore
	call("bob", "HEAD", path, nil, 404)
	call("bob", "GET", base+"media?id="+pic, nil, 404)
	call("bob", "POST", base+"query", M{"view": "explore", "filter": "note", "value": "secret"}, 422)
	if !bytes.Contains(call("bob", "POST", base+"query", M{"view": "explore", "search": "ring", "filter": "technique", "value": "wheel"}, 200), []byte("Foot ring")) {
		t.Fatal("process search")
	}
	if bytes.Contains(call("bob", "POST", base+"query", M{"view": "explore", "before": "1"}, 200), []byte("Foot ring")) {
		t.Fatal("cursor")
	}
	send("bob", M{"action": "delete", "id": id, "rev": 2}, 404)
	send("alice", M{"action": "withdraw", "id": id, "rev": 1}, 409)
	call("bob", "GET", base+"card?id="+file, nil, 422)
	call("alice", "GET", base+"card?id="+file, nil, 200)
	send("bob", M{"action": "follow", "id": a, "rev": 2}, 200)
	for _, action := range []string{"like", "save", "comment", "report"} {
		send("bob", M{"action": action, "rev": 2, "id": id, "reason": "privacy", "snapshot": M{"caption": "Useful"}}, 200)
	}
	comment := find("comment", "")
	decide(comment, 1, "approve")
	for _, v := range []string{"following", "saved", "explore"} {
		out := read("bob", v)
		if strings.Contains(out, piece) || strings.Contains(out, pic) || strings.Contains(out, "secret") || !strings.Contains(out, "Foot ring") || !strings.Contains(out, `"comments":1`) {
			t.Fatal("projection")
		}
	}
	send("bob", M{"action": "delete", "id": comment, "rev": 2}, 200)
	var report string
	check(mod.QueryRow(ctx, "select reports->0->>'id' from review_queue where id=$1", id).Scan(&report))
	decide(report, 2, "resolve")
	decide(id, 2, "hide")
	if _, e := mod.Exec(ctx, "select decide(gen_random_uuid(),$1,2,'restore','stale')", id); e == nil {
		t.Fatal("stale moderator transition")
	}
	call("bob", "GET", path, nil, 404)
	decide(id, 3, "restore")
	decide(a, 2, "suspend")
	call("bob", "GET", path, nil, 404)
	decide(a, 3, "reinstate")
	send("alice", M{"action": "edit", "id": id, "rev": 4, "snapshot": M{"caption": "Revised"}}, 200)
	call("bob", "GET", path, nil, 404)
	decide(id, 5, "approve")
	t.Setenv("COMMUNITY", "off")
	call("bob", "GET", path, nil, 403)
	send("bob", M{"action": "block", "id": a, "rev": 4}, 200)
	t.Setenv("COMMUNITY", "on")
	call("bob", "GET", path, nil, 404)
	send("bob", M{"action": "like", "id": id, "rev": 6}, 404)
	r := httptest.NewRequest("GET", base+"media", nil)
	r.Header.Set("X-Clayday-id", file)
	r.Header.Set("Range", "bytes=0-10")
	r.Header.Set("Authorization", "Bearer bob")
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	if w.Code != 404 {
		t.Fatal("blocked range")
	}
	if strings.Contains(read("alice", "makers"), "bob") {
		t.Fatal("reverse block")
	}
	send("bob", M{"action": "unblock", "id": a, "rev": 0}, 200)
	if strings.Contains(read("bob", "following"), "Revised") {
		t.Fatal("refollow")
	}
	done := make(chan time.Duration, 10)
	for range 10 {
		go func() {
			start := time.Now()
			r := httptest.NewRequest("POST", base+"query", bytes.NewBufferString(`{"view":"explore"}`))
			r.Header.Set("Authorization", "Bearer bob")
			w := httptest.NewRecorder()
			s.ServeHTTP(w, r)
			if w.Code != 200 {
				t.Error("load")
			}
			done <- time.Since(start)
		}()
	}
	times := []time.Duration{}
	for range 10 {
		times = append(times, <-done)
	}
	sort.Slice(times, func(i, j int) bool { return times[i] < times[j] })
	t.Log("10 concurrent explore p50/p95", times[4], times[9])
	t.Log("one-card feed JSON bytes", len(read("bob", "explore")), "single JPEG preview bytes", len(call("bob", "GET", path+"&thumb=1", nil, 200)))
	return path
}
