package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	firebase "firebase.google.com/go/v4"
	"firebase.google.com/go/v4/auth"
	"fmt"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/time/rate"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"regexp"
	"strings"
	"syscall"
	"time"
	_ "time/tzdata"
)

type M = map[string]any
type problem struct {
	code int
	msg  string
}

func fail(code int, msg string) { panic(problem{code, msg}) }
func check(e error) {
	if errors.Is(e, pgx.ErrNoRows) {
		fail(404, "Record unavailable")
	}
	if e != nil {
		panic(e)
	}
}
func require(ok bool) {
	if !ok {
		fail(422, "Check fields, dates and length")
	}
}

var env = os.Getenv

func must(k string) string {
	v := env(k)
	if v == "" {
		panic("missing " + k)
	}
	return v
}

type server struct {
	billingConfig
	ingress        *rate.Limiter
	db             *pgxpool.Pool
	local, worker  bool
	auth           *auth.Client
	removeIdentity func(context.Context, string) error
	files          storage
	slots          chan struct{}
	now            func() time.Time
}
type request struct {
	*server
	context.Context
	r     *http.Request
	w     http.ResponseWriter
	owner string
	tx    pgx.Tx
}

func (q *request) begin()                         { var e error; q.tx, e = q.db.Begin(q); check(e) }
func (q *request) commit()                        { check(q.tx.Commit(q)); q.tx = nil }
func (q *request) exec(s string, a ...any)        { _, e := q.tx.Exec(q, s, a...); check(e) }
func (q *request) row(s string, a ...any) pgx.Row { return q.tx.QueryRow(q, s, a...) }
func (q *request) decode(v any) {
	d := json.NewDecoder(http.MaxBytesReader(q.w, q.r.Body, 16384))
	d.DisallowUnknownFields()
	valid := d.Decode(v) == nil && d.Decode(new(any)) == io.EOF
	q.chargeCommand(v, valid)
	require(valid)
}

// These routes mix ordinary calls with protected actions. Classify the
// bounded body once, outside any lock, before charging even failed attempts.
func (q *request) chargeCommand(v any, valid bool) {
	switch c := v.(type) {
	case *socialChange:
		if valid && safetyAction(c.Action) {
			q.attempt(":safetyAttempts", 1200)
		} else {
			q.attempt(":communityJSON", 3000-1200-200-180)
		}
	case *discovery:
		switch {
		case valid && c.View == "export":
			q.attempt(":socialExport", 180)
		case valid && one(c.View, "mine|blocked"):
			q.attempt(":manage", 200)
		default:
			q.attempt(":communityJSON", 3000-1200-200-180)
		}
	case *planCommand:
		if valid && c.Action == "optOut" {
			q.attempt(":withdrawConsent", 20)
		} else {
			q.attempt(":planActions", 60)
		}
	}
}
func (q *request) attempt(bucket string, max int) {
	q.begin()
	q.count(q.owner+bucket, max)
	q.commit()
}
func (q *request) count(bucket string, max int) {
	q.charge(bucket, 1, max)
}
func (q *request) charge(bucket string, amount, max int) {
	var n int
	check(q.row("insert into counter(bucket,n) values($1,$2) on conflict(bucket,period) do update set n=counter.n+excluded.n returning n", bucket, amount).Scan(&n))
	if n > max {
		fail(429, "Daily limit reached. Try again tomorrow UTC.")
	}
}
func (q *request) lock() {
	check(q.row("select id from account where id=$1 and state='active' for update", q.owner).Scan(new(string)))
}
func (q *request) activeRead() {
	check(q.row("select id from account where id=$1 and state='active' for share", q.owner).Scan(new(string)))
}
func (q *request) identify() {
	h := q.r.Header.Get("Authorization")
	if !strings.HasPrefix(h, "Bearer ") {
		fail(401, "Sign in again")
	}
	uid := h[7:]
	email := uid
	recent, verified := true, true
	deleting := q.r.Method == "DELETE" && q.r.URL.Path == "/v1/me"
	if q.local {
		if uid != "alice" && uid != "bob" {
			fail(401, "Sign in again")
		}
	} else {
		t, e := q.auth.VerifyIDTokenAndCheckRevoked(q, uid)
		if e != nil {
			if auth.IsIDTokenInvalid(e) || auth.IsIDTokenRevoked(e) || auth.IsUserDisabled(e) || auth.IsIDTokenExpired(e) || auth.IsUserNotFound(e) {
				fail(401, "Sign in again")
			}
			fail(503, "Identity unavailable")
		}
		verified = t.Claims["email_verified"] == true
		if !deleting && !verified {
			fail(403, "Verify your email first")
		}
		uid = t.UID
		email, _ = t.Claims["email"].(string)
		email = strings.ToLower(email)
		recent = t.AuthTime > q.now().Unix()-300 && t.AuthTime <= q.now().Unix()+30
	}
	require(q.r.URL.RawQuery == "" && !q.r.URL.ForceQuery)
	if deleting && !recent {
		fail(401, "Reauthenticate first")
	}
	q.begin()
	var state string
	find := func() error {
		return q.row("select id,state from account where subject=$1", uid).Scan(&q.owner, &state)
	}
	if deleting {
		// Serialize a login-only cancellation against first admission.
		q.exec("select pg_advisory_xact_lock(401)")
	}
	e := find()
	if deleting {
		if errors.Is(e, pgx.ErrNoRows) {
			// A pending cleanup row grants no studio access. Bound creation
			// independently of admitted members' deletion rights.
			q.count("loginCancellations", 20)
			check(q.row("insert into account(subject) values($1) returning id", uid).Scan(&q.owner))
		} else {
			check(e)
			if state == "deleting" {
				q.commit()
				return
			}
			if !verified || state != "active" {
				fail(403, "Account unavailable")
			}
		}
		if verified {
			q.exec("delete from invite where email=$1", email)
		}
		q.socialLock()
		q.exec("insert into handle_hold(digest) select sha256(convert_to(handle,'UTF8')) from publication where owner=$1 and kind='profile' on conflict do nothing", q.owner)
		q.exec("delete from edge where owner=$1", q.owner)
		q.exec("delete from publication where owner=$1", q.owner)
		q.exec("insert into provider_cleanup(customer,scope) select customer,scope from billing where owner=$1 and scope<>'local' on conflict do nothing", q.owner)
		q.exec("delete from milestone where owner=$1", q.owner)
		q.exec("update account set state='deleting' where id=$1", q.owner)
		q.exec("delete from device where owner=$1", q.owner)
		q.exec("update asset set status='trash',cleanup=now() where owner=$1", q.owner)
		q.commit()
		return
	}
	if errors.Is(e, pgx.ErrNoRows) && q.r.URL.Path == "/v1/me" && q.r.Method == "GET" {
		q.exec("select pg_advisory_xact_lock(401)")
		e = find()
		if errors.Is(e, pgx.ErrNoRows) {
			open := env("ADMISSION") == "verified" && env("APPROVE_SIGNUP") == "bounded-50"
			if !open && env("ADMISSION") != "on" {
				fail(403, "Beta admission paused")
			}
			var ok bool
			check(q.row("select count(*)<50 and ($1 or exists(select from invite where email=$2)) from account", q.local || open, email).Scan(&ok))
			if !ok {
				fail(403, "Private beta. Contact support for access.")
			}
			if open {
				q.count("signup", 5)
			}
			q.exec("delete from invite where email=$1", email)
			e = q.row("insert into account(subject) values($1) returning id,state", uid).Scan(&q.owner, &state)
		}
	}
	if errors.Is(e, pgx.ErrNoRows) || state != "" && state != "active" {
		fail(403, "Account unavailable or deletion pending")
	}
	check(e)
	// Partition the existing daily envelopes. In particular, a browse storm
	// cannot strand the owner without a way to export data or withdraw consent.
	switch q.r.Method + " " + q.r.URL.Path {
	case "POST /v1/community/change", "POST /v1/community/query", "POST /v1/plan":
		// Charged in decode after releasing this transaction.
	case "GET /v1/export", "GET /v1/plan":
		q.count(q.owner+":export", 120)
	case "GET /v1/community/media", "GET /v1/community/card", "POST /v1/community/stage":
		q.count("communityAttempts", 50000)
		q.count(q.owner+":community", 1000)
	case "GET /v1/me":
		// Leave the last twenty ordinary calls for reopening Settings after
		// a restart, even when catalog refresh is rate limited.
		q.count(q.owner+":requests", 3800)
	default:
		q.count(q.owner+":requests", 3780)
	}
	q.commit()
}
func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 55*time.Second)
	defer cancel()
	q := &request{s, ctx, r, w, "", nil}
	id := rand.Text()
	w.Header().Set("X-Request-ID", id)
	w.Header().Set("Cache-Control", "private,no-store")
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	code := 200
	defer func() {
		if q.tx != nil {
			q.tx.Rollback(context.Background())
		}
		if e := recover(); e != nil {
			p, ok := e.(problem)
			if !ok {
				p = problem{503, "Temporarily unavailable"}
				slog.Error("request failed", "type", fmt.Sprintf("%T", e), "request", id)
			}
			code = p.code
			w.WriteHeader(code)
			json.NewEncoder(w).Encode(M{"error": p.msg, "request": id})
		}
		slog.Info("request", "id", id, "status", code, "worker", s.worker)
	}()
	if s.ingress != nil && !s.ingress.Allow() {
		fail(429, "Busy. Try again shortly.")
	}
	route := r.Method + " " + r.URL.Path
	var result any = M{"ok": true}
	if route == "GET /health" {
		// Liveness only. Never let anonymous probes keep Neon awake.
		result = M{"ok": true}
	} else if s.worker {
		if route != "POST /tick" {
			fail(404, "Unknown route")
		}
		q.tick()
		q.reconcile()
	} else if route == "POST /provider/revenuecat" {
		q.webhook()
	} else {
		q.identify()
		switch route {
		case "DELETE /v1/me":
		case "GET /v1/me":
			result = q.me()
		case "GET /v1/records", "GET /v1/export":
			result = q.list()
		case "POST /v1/community/query":
			result = q.browse()
		case "POST /v1/community/change":
			q.socialChange()
		case "GET /v1/community/media", "GET /v1/community/card":
			q.communityMedia()
			return
		case "POST /v1/community/stage":
			q.upload()
		case "POST /v1/plan":
			result = q.planAction()
		case "GET /v1/plan":
			result = q.planExport()
		case "POST /v1/story":
			q.story()
			return
		case "POST /v1/change":
			q.change()
		case "POST /v1/media":
			q.upload()
		case "GET /v1/media":
			q.download()
			return
		case "POST /v1/device":
			q.device()
		case "GET /v1/weather":
			result = q.weather()
		default:
			fail(404, "Unknown route")
		}
	}
	json.NewEncoder(w).Encode(result)
}

var loop = regexp.MustCompile(`^(localhost|127\.0\.0\.1)$`)

func config(local bool, dsn string) *pgxpool.Config {
	u, e := url.Parse(dsn)
	if e != nil {
		panic("invalid database URL")
	}
	c, e := pgxpool.ParseConfig(dsn)
	if e != nil {
		panic("invalid database configuration")
	}
	cc := c.ConnConfig
	if len(cc.Fallbacks) > 0 || u.Hostname() != cc.Host || u.Scheme != "postgresql" || env("PGSERVICE") != "" || env("PGHOSTADDR") != "" {
		panic("unsafe database")
	}
	if local {
		if env("K_SERVICE") != "" || env("K_REVISION") != "" || env("CLOUD_RUN_JOB") != "" || !loop.MatchString(cc.Host) || cc.Database != "clayday" {
			panic("unsafe local configuration")
		}
	} else if env("FIREBASE_AUTH_EMULATOR_HOST") != "" || env("STORAGE_EMULATOR_HOST") != "" || !strings.HasSuffix(cc.Host, ".neon.tech") || !strings.Contains(cc.Host, "-pooler.") || u.RawQuery != "sslmode=verify-full" || cc.TLSConfig == nil || cc.TLSConfig.InsecureSkipVerify {
		panic("unsafe hosted configuration")
	}
	c.MaxConns = 5
	c.MinConns = 0
	c.MaxConnIdleTime = time.Minute
	cc.DefaultQueryExecMode = pgx.QueryExecModeDescribeExec
	cc.RuntimeParams["timezone"] = "UTC"
	cc.ConnectTimeout = 5 * time.Second
	return c
}
func validateRuntime(cfg *pgxpool.Config, mode, role string) {
	cc := cfg.ConnConfig
	project := must("FIREBASE_PROJECT")
	if cc.User != "clayday_"+role || cc.Password == "" || cc.Database == "" ||
		env("GOOGLE_CLOUD_PROJECT") != project || strings.HasSuffix(project, "-staging") != (mode == "staging") ||
		env("K_SERVICE") != "clayday-"+role {
		panic("invalid runtime identity")
	}
}
func schemaReady(ctx context.Context, db *pgxpool.Pool) bool {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	var ready bool
	return db.QueryRow(ctx, "select array_agg(version order by version)=array[1,2,3,4,5] from schema_version").Scan(&ready) == nil && ready
}

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	mode := must("MODE")
	role := must("ROLE")
	if mode != "local" && mode != "staging" && mode != "production" || role != "api" && role != "worker" && role != "review" {
		panic("invalid mode")
	}
	s := &server{ingress: rate.NewLimiter(35, 70), local: mode == "local", worker: role == "worker", slots: make(chan struct{}, 1), now: time.Now}
	var e error
	cfg := config(s.local, must("DATABASE_URL"))
	if role == "review" {
		if !review(s.local, cfg) {
			slog.Error("Review command denied or failed")
			os.Exit(1)
		}
		return
	}
	if !s.local {
		validateRuntime(cfg, mode, role)
	}
	s.configureBilling(mode)
	s.db, e = pgxpool.NewWithConfig(ctx, cfg)
	check(e)
	defer s.db.Close()
	if !schemaReady(ctx, s.db) {
		panic("database unavailable or incompatible schema")
	}
	addr := ":" + must("PORT")
	if s.local {
		addr = "127.0.0.1" + addr
		s.files = disk(must("OBJECT_DIR"))
	} else {
		for _, key := range []string{"ADMISSION", "UPLOAD", "CLIPS", "WEATHER", "COMMUNITY", "SOCIAL_WRITE", "PUBLISH", "MODERATION", "SOCIAL_CLIPS"} {
			if !one(must(key), "on|off") && !(key == "ADMISSION" && env(key) == "verified" && env("APPROVE_SIGNUP") == "bounded-50") {
				panic("invalid switch")
			}
		}
		app, e := firebase.NewApp(ctx, &firebase.Config{ProjectID: must("FIREBASE_PROJECT")})
		check(e)
		s.auth, e = app.Auth(ctx)
		check(e)
		s.removeIdentity = s.auth.DeleteUser
		s.files = bucket()
		if env("WEATHER") == "on" {
			must("WEATHER_KEY")
		}
		if s.worker {
			must("EXPO_TOKEN")
		}
	}
	srv := http.Server{Addr: addr, Handler: s, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 35 * time.Second, WriteTimeout: 65 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16384}
	go func() {
		if e := srv.ListenAndServe(); e != http.ErrServerClosed {
			slog.Error("listen failed")
			stop()
		}
	}()
	<-ctx.Done()
	shutdown, cancel := context.WithTimeout(context.Background(), 9*time.Second)
	defer cancel()
	srv.Shutdown(shutdown)
}

// Recover here only to roll back before the HTTP boundary maps errors.
func (q *request) finish() {
	if e := recover(); e != nil {
		q.tx.Rollback(context.Background())
		q.tx = nil
		panic(e)
	}
	q.commit()
}
