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

func exerciseCommunity(t *testing.T, s *server, mod *pgxpool.Pool, call func(string, string, string, any, int) []byte, piece, entry, pic, vid string, img []byte, restoreHash func(), admin, worker *pgxpool.Pool) string {
	ctx := context.Background()
	for _, pool := range []*pgxpool.Pool{s.db, worker, mod} {
		if !schemaReady(ctx, pool) {
			t.Fatal("schema not accessible")
		}
	}
	sql := func(query string, args ...any) {
		t.Helper()
		if _, err := admin.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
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
	for _, path := range []string{"query", "change", "stage", "media", "card"} {
		method := "POST"
		if path == "media" || path == "card" {
			method = "GET"
		}
		call("invalid", method, base+path, nil, 401)
	}
	call("bob", "POST", base+"change", M{"action": "post", "owner": "alice"}, 422)
	if strings.Contains(read("alice", "mine"), "self") {
		t.Fatal("implicit profile")
	}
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
	if e := mod.QueryRow(ctx, "select video and length(content_hash)=32 and length(poster_hash)=32 from preview_pair((select (media->0->>'id')::uuid from review_queue where id=$1))", id).Scan(&ok); e != nil || !ok {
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
	t.Setenv("SOCIAL_CLIPS", "off")
	call("bob", "GET", base+"media?id="+file+"&thumb=1", nil, 403)
	call("bob", "GET", base+"media?id="+file, nil, 403)
	t.Setenv("SOCIAL_CLIPS", "on")
	send("bob", M{"action": "report", "id": id, "rev": 2, "reason": "abuse"}, 200)
	send("alice", M{"action": "delete", "id": id, "rev": 2}, 200)
	var removed string
	check(mod.QueryRow(ctx, "select reports->0->>'id' from review_inbox where id=$1 and state='deleted' and snapshot='{}' and media is null and maker=$2", id, a).Scan(&removed))
	decide(removed, 2, "resolve")
	call("bob", "GET", base+"media?id="+file, nil, 404)
	expired := "82000000-0000-4000-8000-000000000099"
	call("alice", "POST", base+"stage?id="+expired, img, 200)
	sql("update asset set cleanup=now()-interval '1 minute' where id=$1", expired)
	ws := *s
	ws.worker = true
	ws.db = worker
	ws.files = interruptedStore{s.files}
	rec := httptest.NewRecorder()
	ws.ServeHTTP(rec, httptest.NewRequest("POST", "/tick", nil))
	if rec.Code != 200 {
		t.Fatal("failed tick")
	}
	check(admin.QueryRow(ctx, "select status='trash' and cleanup>now() from asset where id=$1", expired).Scan(&ok))
	if !ok {
		t.Fatal("expired stage revived")
	}
	send("alice", M{"action": "post", "rev": 0, "snapshot": M{"caption": "Expired"}, "uploads": []string{expired}}, 404)
	sql("update asset set cleanup=now() where id=$1", expired)
	stage := base + "stage?id=82000000-0000-4000-8000-000000000000"
	// Staging shares the owner's free limit even though its target is null.
	sql("insert into asset(owner,id,bytes,digest,video,status,cleanup) select id,gen_random_uuid(),99000001,'charged',false,'trash',now() from account where subject='alice'")
	call("alice", "POST", stage, img, 507)
	sql("delete from asset where bytes=99000001")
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
	send("alice", M{"action": "post", "op": c["op"], "rev": 0, "snapshot": M{"caption": "Replacement"}}, 409)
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
	// Same intent on distinct connections must apply once and replay cleanly.
	follow := M{"action": "follow", "id": a, "rev": 2, "op": "84000000-0000-4000-8000-000000000001"}
	raw, _ := json.Marshal(follow)
	statuses := make(chan int, 2)
	for range 2 {
		go func() {
			r := httptest.NewRequest("POST", base+"change", bytes.NewReader(raw))
			r.Header.Set("Authorization", "Bearer bob")
			w := httptest.NewRecorder()
			s.ServeHTTP(w, r)
			statuses <- w.Code
		}()
	}
	if first, second := <-statuses, <-statuses; first != 200 || second != 200 {
		t.Fatal("follow replay", first, second)
	}
	check(admin.QueryRow(ctx, "select count(*)=1 from edge where target=$1 and kind='follow'", a).Scan(&ok))
	if !ok {
		t.Fatal("duplicate follow")
	}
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
	send("alice", M{"action": "delete", "id": comment, "rev": 2}, 404)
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
	call("alice", "GET", "/v1/records", nil, 200)
	call("alice", "POST", base+"query", M{"view": "makers"}, 403)
	send("alice", M{"action": "comment", "id": id, "rev": 4, "snapshot": M{"caption": "Suspended"}}, 403)
	read("alice", "export")
	call("bob", "GET", path, nil, 404)
	decide(a, 3, "reinstate")
	send("alice", M{"action": "edit", "id": id, "rev": 4, "snapshot": M{"caption": "Revised"}}, 200)
	call("bob", "GET", path, nil, 404)
	decide(id, 5, "approve")
	sql("update counter set n=1420 where bucket=(select id::text||':communityJSON' from account where subject='bob')")
	sql("update counter set n=700 where bucket=(select id::text||':socialAttempts' from account where subject='bob')")
	sql("update counter set n=1000 where bucket=(select id::text||':community' from account where subject='bob')")
	send("bob", M{"action": "like", "rev": 6, "id": id}, 429)
	call("bob", "POST", base+"query", M{"view": "explore"}, 429)
	read("bob", "mine")
	read("bob", "export")
	sql("update counter set n=10 where bucket like '%:community'")
	t.Setenv("COMMUNITY", "off")
	call("bob", "GET", path, nil, 403)
	send("bob", M{"action": "report", "id": id, "rev": 6, "reason": "spam"}, 200)
	send("bob", M{"action": "report", "id": id, "rev": 6, "reason": "spam"}, 200)
	check(mod.QueryRow(ctx, "select reports->0->>'id' from review_inbox where id=$1 and jsonb_array_length(reports)=1", id).Scan(&report))
	decide(report, 6, "resolve")
	send("bob", M{"action": "block", "id": a, "rev": 4}, 200)
	sql("update counter set n=20 where bucket like '%:socialAttempts' or bucket like '%:communityJSON'")
	t.Setenv("COMMUNITY", "on")
	for _, view := range []string{"profile", "posts", "detail", "comments"} {
		target := id
		if view == "profile" || view == "posts" {
			target = a
		}
		out := call("bob", "POST", base+"query", M{"view": view, "id": target}, 200)
		if !bytes.Contains(out, []byte(`"items":[]`)) {
			t.Fatal("blocked direct lookup", view)
		}
	}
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
	// Exercise a populated feed at the hosted five-connection pool bound.
	sql("insert into publication(owner,kind,state,snapshot) select id,'post','live',jsonb_build_object('caption','Load sample') from account cross join generate_series(1,150) n where subject='alice'")
	sql("insert into publication(owner,kind,state,parent,snapshot) select owner,'comment','live',id,'{}' from publication where snapshot->>'caption'='Load sample'")
	sql("insert into edge select a.id,p.id,'follow' from account a, publication p where a.subject='bob' and p.handle='alice'")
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
	firstPage := read("bob", "following")
	t.Log("12-card feed JSON bytes", len(firstPage))
	var page struct{ Items []struct{ ID, Cursor string } }
	check(json.Unmarshal([]byte(firstPage), &page))
	if len(page.Items) != 12 {
		t.Fatal("short page")
	}
	secondPage := string(call("bob", "POST", base+"query", M{"view": "following", "before": page.Items[11].Cursor}, 200))
	if strings.Count(secondPage, "Load sample") != 12 {
		t.Fatal("missing next page")
	}
	for _, v := range page.Items {
		if strings.Contains(secondPage, v.ID) {
			t.Fatal("repeated cursor item")
		}
	}
	sql("delete from publication where snapshot->>'caption'='Load sample'")
	t.Log("one-card feed JSON bytes", len(read("bob", "explore")), "single JPEG preview bytes", len(call("bob", "GET", path+"&thumb=1", nil, 200)))
	return path
}
