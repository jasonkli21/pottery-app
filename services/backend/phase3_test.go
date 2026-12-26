package main

import (
	"bytes"
	"context"
	"encoding/json"
	"github.com/jackc/pgx/v5/pgxpool"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type fakeProvider func(*http.Request) (*http.Response, error)

func (f fakeProvider) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestRevenueCatLookup(t *testing.T) {
	b := billingConfig{project: "projExample", environment: "sandbox", apps: map[string]string{"appX": "app_store"}, products: map[string]string{"prodX": "appX"}}
	for _, app := range []string{"appX", "wrongApp"} {
		b.transport = fakeProvider(func(r *http.Request) (*http.Response, error) {
			var raw string
			switch r.URL.RequestURI() {
			case "/v2/projects/projExample/customers/owner/subscriptions?limit=20&environment=sandbox":
				raw = `{"object":"list","items":[{"customer_id":"owner","original_customer_id":"owner","environment":"sandbox","store":"app_store","product_id":"prodX","ownership":"purchased","gives_access":true,"status":"active","current_period_starts_at":1,"current_period_ends_at":4000,"auto_renewal_status":"will_change_product","entitlements":{"items":[{"lookup_key":"clayday_pro"}]}}]}`
			case "/v2/projects/projExample/products/prodX":
				raw = `{"id":"prodX","app_id":"` + app + `"}`
			default:
				t.Fatal("unexpected path")
			}
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(raw))}, nil
		})
		q := request{Context: context.Background(), server: &server{billingConfig: b, now: func() time.Time { return time.UnixMilli(100) }}}
		if p, ok := q.lookup("owner"); ok != (app == "appX") || ok && p.state != "active" {
			t.Fatal("bad app binding")
		}
	}
}
func TestProviderFailure(t *testing.T) {
	for _, code := range []int{0, 429, 500, 302, 200} {
		b := billingConfig{project: "projTest", readKey: "fixture", transport: fakeProvider(func(r *http.Request) (*http.Response, error) {
			if r.URL.Host != "api.revenuecat.com" || r.Header.Get("Authorization") != "Bearer fixture" {
				t.Fatal("unexpected provider request")
			}
			if code == 0 {
				return nil, context.DeadlineExceeded
			}
			return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(strings.Repeat(" ", 262145) + "{}"))}, nil
		})}
		if b.get(context.Background(), "/test", &subscriptions{}) {
			t.Fatal("accepted failed lookup")
		}
	}
}
func TestClosedBilling(t *testing.T) {
	for _, k := range []string{"SALES", "RECONCILE", "WEBHOOK", "PRO", "PRO_STORAGE", "METRICS"} {
		t.Setenv(k, "off")
	}
	s := server{}
	s.configureBilling("production")
	if s.sales || s.features || s.syncPlans || s.secret != "" || s.metrics || s.storagePlus {
		t.Fatal("unsafe defaults")
	}
	for _, k := range []string{"SALES", "RECONCILE", "PRO_STORAGE"} {
		t.Setenv(k, "on")
		func() {
			defer func() {
				if recover() == nil {
					t.Fatal("production enabled")
				}
			}()
			s.configureBilling("production")
		}()
		t.Setenv(k, "off")
	}
}
func TestProviderProjection(t *testing.T) {
	b := billingConfig{environment: "sandbox", apps: map[string]string{"app": "app_store"}, products: map[string]string{"prod": "app"}}
	raw := `{"object":"list","items":[{"customer_id":"one","original_customer_id":"one","environment":"sandbox","store":"app_store","product_id":"prod","ownership":"purchased","gives_access":true,"status":"active","current_period_starts_at":10,"current_period_ends_at":5000,"auto_renewal_status":"will_renew","entitlements":{"items":[{"lookup_key":"clayday_pro"}]}}]}`
	for _, tc := range []struct{ from, to, want string }{{"one", "one", "active"}, {"will_renew", "will_not_renew", "nonrenewing"}, {"active", "in_grace_period", "grace"}, {"true", "false", "ended"}, {"sandbox", "production", ""}, {"one", "two", ""}, {"app_store", "play_store", ""}, {"purchased", "family_shared", ""}, {"5000", "500", ""}, {"clayday_pro", "wrong", "ended"}, {`"prod"`, `"bad"`, ""}, {"active", "expired", ""}} {
		var list subscriptions
		if json.Unmarshal([]byte(strings.Replace(raw, tc.from, tc.to, 1)), &list) != nil {
			t.Fatal("fixture")
		}
		p, ok := b.projectAccess(list, "one", time.UnixMilli(1000))
		if ok != (tc.want != "") || p.state != tc.want {
			t.Errorf("unexpected decision %s", tc.to)
		}
	}
}
func testProviderAdmission(t *testing.T, local *server, sql func(string, ...any)) {
	t.Helper()
	hosted := *local
	hosted.local = false
	hosted.scope = "test-staging"
	var id string
	check(hosted.db.QueryRow(t.Context(), "select id from account where subject='bob'").Scan(&id))
	requestID := func() (status int, identity string) {
		t.Helper()
		q := request{server: &hosted, Context: t.Context(), owner: id, w: httptest.NewRecorder(),
			r: httptest.NewRequest("POST", "/v1/plan", strings.NewReader(`{"action":"identify"}`))}
		defer func() {
			if err := recover(); err != nil {
				if p, ok := err.(problem); ok {
					status = p.code
				} else {
					t.Fatalf("provider admission failed under API role: %v", err)
				}
			}
		}()
		return 200, q.planAction().(M)["identity"].(string)
	}
	code, before := requestID()
	if code != 200 || !uuid.MatchString(before) {
		t.Fatal("no provider identity")
	}
	sql("insert into provider_cleanup(customer,scope) select gen_random_uuid(),'queue-test' from generate_series(1,50)")
	if code, after := requestID(); code != 200 || before != after {
		t.Fatal("backlog broke existing restore")
	}
	sql("delete from billing where scope='test-staging'")
	if code, _ := requestID(); code != 503 {
		t.Fatal("new mapping admitted at capacity")
	}
	sql("delete from provider_cleanup where scope='queue-test'")
}

func phaseThree(t *testing.T, s *server, worker *pgxpool.Pool, call func(string, string, string, any, int) []byte, sql func(string, ...any), entry, pic string) {
	t.Helper()
	saved := *s
	defer func() { *s = saved }()
	s.billingConfig = billingConfig{scope: "local", syncPlans: true, sales: true, features: true, storagePlus: true, metrics: true, secret: strings.Repeat("x", 45), apps: map[string]string{"app": "app_store"}, environment: "sandbox"}
	tick := func() {
		s.worker = true
		s.db = worker
		call("", "POST", "/tick", nil, 200)
		s.worker = false
		s.db = saved.db
	}
	action := func(a string, code int) []byte {
		return call("alice", "POST", "/v1/plan", M{"action": a, "op": map[string]string{"simulate": "30000000-0000-4000-8000-000000000001", "cancel": "30000000-0000-4000-8000-000000000002", "refund": "30000000-0000-4000-8000-000000000003"}[a]}, code)
	}
	const preset = "30000000-0000-4000-8000-000000000004"
	const target = "30000000-0000-4000-8000-000000000005"
	c := change{Op: preset, ID: preset, Kind: "preset", Body: fields{"title": "Wheel", "clay": "red", "step1": "Look", "hours1": "4"}}
	mut := func(v any, n int) { call("alice", "POST", "/v1/change", v, n) }
	mut(c, 409)
	// Exercise the non-local plan handler with an already authenticated owner.
	// Synthetic purchases ordinarily bypass the provider backlog guard entirely.
	testProviderAdmission(t, s, sql)
	call("alice", "POST", "/v1/plan", M{"action": "refresh", "tier": "active"}, 422)
	call("alice", "POST", "/v1/plan", M{"action": "optIn", "rev": 0}, 200)
	var result struct{ Identity string }
	json.Unmarshal(action("identify", 200), &result)
	if !uuid.MatchString(result.Identity) {
		t.Fatal("identity")
	}
	action("simulate", 200)
	action("simulate", 200)
	mut(c, 409)
	tick()
	check := func(u string, pro bool) {
		var m struct {
			Plan  plan
			Limit int
		}
		json.Unmarshal(call(u, "GET", "/v1/me", nil, 200), &m)
		if m.Plan.Pro != pro || (m.Limit > quota) != pro {
			t.Fatalf("wrong plan %s", m.Plan.State)
		}
	}
	check("alice", true)
	check("bob", false)
	s.scope = "different-project"
	var changed struct{ Plan plan }
	if e := json.Unmarshal(call("alice", "GET", "/v1/me", nil, 200), &changed); e != nil || changed.Plan.State != "review" || changed.Plan.Pro || changed.Plan.Sales || changed.Plan.Sync || changed.Plan.Until != nil {
		t.Fatal("unexpected access after project change", e)
	}
	action("identify", 403)
	s.scope = "local"
	// The higher quota is independent from Pro and never exempts new reservations from charging trash.
	sql("insert into asset(owner,id,bytes,digest,video,status,cleanup) select id,gen_random_uuid(),101000000,'x',false,'trash',now()+interval '1 day' from account where subject='alice'")
	image := call("alice", "GET", "/v1/media?id="+pic, nil, 200)
	path := "/v1/media?id=30000000-0000-4000-8000-000000000010&target=" + entry
	s.storagePlus = false
	call("alice", "POST", path, image, 507)
	s.storagePlus = true
	call("alice", "POST", path, image, 200)
	if !bytes.Contains(call("alice", "GET", "/v1/plan", nil, 200), []byte(`"paid"`)) {
		t.Fatal("worker consent milestone missing")
	}
	mut(c, 200)
	mut(change{ID: target, Op: target, Kind: "piece", Body: fields{"title": "example", "stage": "Forming"}}, 200)
	app := M{"id": preset, "rev": 2, "fields": []string{"clay"}, "checks": []M{{"step": 1, "due": s.now().Add(time.Hour), "zone": "UTC"}}}
	apply := M{"op": "30000000-0000-4000-8000-000000000006", "id": target, "kind": "piece", "rev": 1, "apply": app}
	mut(apply, 409)
	app["rev"] = 1
	// Roll back the first task and the selected fields when a later check is invalid.
	checks := app["checks"].([]M)
	app["checks"] = append(checks, M{"step": 2, "due": s.now().Add(time.Hour), "zone": "UTC"})
	mut(apply, 422)
	app["checks"] = checks
	mut(apply, 200)
	mut(apply, 200)
	if !bytes.Contains(call("alice", "GET", "/v1/plan", nil, 200), []byte(`"piece"`)) {
		t.Fatal("missing milestone")
	}
	photo := M{"id": entry, "rev": 1, "photo": pic}
	story := M{"title": "My bowl", "photos": []M{photo}}
	call("bob", "POST", "/v1/story", story, 409)
	sql("insert into billing(owner,scope,state,product,checked,valid_until) select id,'local','active','synthetic',$1,$2 from account where subject='bob'", s.now(), s.now().Add(time.Hour))
	call("bob", "POST", "/v1/story", story, 404)
	call("bob", "POST", "/v1/change", change{ID: preset, Kind: "preset", Rev: 1, Op: preset, Delete: true}, 404)
	sql("delete from billing where owner=(select id from account where subject='bob')")
	sql("insert into counter(bucket,n) values('stories',200)")
	call("alice", "POST", "/v1/story", story, 429)
	sql("delete from counter where bucket='stories'")
	if !bytes.HasPrefix(call("alice", "POST", "/v1/story", story, 200), []byte{255, 216}) {
		t.Fatal("story")
	}
	photo["rev"] = 2
	call("alice", "POST", "/v1/story", story, 404)
	photo["rev"] = 1
	s.files = corruptStore{saved.files}
	call("alice", "POST", "/v1/story", story, 503)
	s.files = saved.files
	hook := M{"event": M{"type": "RENEWAL", "id": "test", "app_id": "app", "environment": "SANDBOX", "app_user_id": result.Identity}}
	call("alice", "POST", "/provider/revenuecat", hook, 401)
	call(s.secret, "POST", "/provider/revenuecat", M{"event": "bad"}, 422)
	call(s.secret, "POST", "/provider/revenuecat", M{"event": strings.Repeat("X", 16385)}, 413)
	hook["event"].(M)["environment"] = "PRODUCTION"
	call(s.secret, "POST", "/provider/revenuecat", hook, 422)
	hook["event"].(M)["environment"] = "SANDBOX"
	for range 2 {
		call(s.secret, "POST", "/provider/revenuecat", hook, 200)
	}
	tick()
	// A second worker skips the leased row. Concurrent refresh invalidates the first result.
	replica := *s
	replica.worker = true
	replica.local = false
	replica.db = worker
	start, release, done := make(chan struct{}, 2), make(chan struct{}), make(chan struct{})
	replica.transport = fakeProvider(func(r *http.Request) (*http.Response, error) {
		start <- struct{}{}
		select {
		case <-release:
		case <-r.Context().Done():
			return nil, r.Context().Err()
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"object":"list","items":[]}`))}, nil
	})
	sql("update billing set due=now() where scope='local'")
	runWorker := func() { q := request{Context: context.Background(), server: &replica}; q.reconcile() }
	go func() { defer close(done); runWorker() }()
	select {
	case <-start:
	case <-time.After(3 * time.Second):
		t.Fatal("worker missed due claim")
	}
	runWorker()
	action("refresh", 200)
	close(release)
	<-done
	if len(start) != 0 {
		t.Fatal("concurrent duplicate lookup")
	}
	check("alice", true)
	sql("update billing set lease=null where scope='local'")
	// A worker that returns after a new hint must not overwrite the verified grant.
	s.local = false
	s.transport = fakeProvider(func(r *http.Request) (*http.Response, error) {
		sql("update billing set generation=generation+1 where scope='local'")
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"object":"list","items":[]}`))}, nil
	})
	sql("update billing set due=now() where scope='local'")
	tick()
	s.local = true
	check("alice", true)
	sql("update billing set lease=null where scope='local'")
	s.local = false
	s.transport = fakeProvider(func(r *http.Request) (*http.Response, error) { return nil, context.DeadlineExceeded })
	tick()
	s.local = true
	check("alice", true)
	sql("update billing set failures=0,due=clock_timestamp() where scope='local'")
	action("cancel", 200)
	tick()
	check("alice", true)
	if !bytes.Contains(call("alice", "GET", "/v1/plan", nil, 200), []byte("nonrenewing")) {
		t.Fatal("renewal")
	}
	s.now = func() time.Time { return saved.now().Add(25 * time.Hour) }
	check("alice", false)
	s.now = saved.now
	action("refund", 200)
	tick()
	call("alice", "POST", path, image, 200)
	call("alice", "POST", "/v1/media?id=30000000-0000-4000-8000-000000000011&target="+entry, image, 507)
	call("alice", "GET", "/v1/export", nil, 200)
	sql("delete from asset where bytes=101000000")
	mut(change{Op: "30000000-0000-4000-8000-000000000012", ID: "30000000-0000-4000-8000-000000000010", Kind: "media", Delete: true}, 200)
	tick()
	check("alice", false)
	mut(c, 200)
	mut(apply, 200)
	c.Rev = 1
	c.Op = "30000000-0000-4000-8000-000000000007"
	c.Body["clay"] = "new"
	mut(c, 200)
	sql("update counter set n=3780 where bucket=(select id::text||':requests' from account where subject='alice')")
	call("alice", "GET", "/v1/records", nil, 429)
	call("alice", "GET", "/v1/me", nil, 200)
	call("alice", "GET", "/v1/export", nil, 200)
	s.metrics = false
	call("alice", "POST", "/v1/plan", M{"action": "optOut", "rev": 1}, 200)
	call("alice", "POST", "/v1/plan", M{"action": "optOut", "rev": 1}, 200)
	sql("update counter set n=100 where bucket like '%:requests'")
	if !bytes.Contains(call("alice", "GET", "/v1/plan", nil, 200), []byte(`"events":[]`)) {
		t.Fatal("opt out")
	}
	mut(change{Op: "30000000-0000-4000-8000-000000000008", ID: target, Kind: "piece", Rev: 2, Delete: true}, 200)
	mut(change{Op: "30000000-0000-4000-8000-000000000009", ID: preset, Kind: "preset", Rev: 2, Delete: true}, 200)
	hook["event"].(M)["id"] = "linked"
	hook["event"].(M)["aliases"] = []string{result.Identity, "12345678-0000-4000-8000-000000000000"}
	call(s.secret, "POST", "/provider/revenuecat", hook, 200)
	action("identify", 403)
	sql("update billing set hold=false where scope='local'")
	delete(hook["event"].(M), "aliases")
	hook["event"].(M)["id"] = "transfer"
	hook["event"].(M)["type"] = "TRANSFER"
	call(s.secret, "POST", "/provider/revenuecat", hook, 200)
	action("identify", 403)
	// Keep a synthetic vendor cleanup fixture through the normal account deletion below.
	sql("update billing set scope='isolated-test' where scope='local'")
}
