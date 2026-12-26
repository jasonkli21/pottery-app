package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"github.com/jackc/pgx/v5"
	"net/http"
	"regexp"
	"strings"
	"time"
)

type billingConfig struct {
	transport                                        http.RoundTripper
	scope, project, environment, secret, readKey     string
	apps, products                                   map[string]string
	sales, syncPlans, features, storagePlus, metrics bool
}

func (s *server) configureBilling(mode string) {
	flag := func(k string) bool {
		v := env(k)
		if v != "" && !one(v, "on|off") {
			panic("invalid billing flag")
		}
		return v == "on"
	}
	s.sales = flag("SALES")
	s.syncPlans = flag("RECONCILE")
	s.features = flag("PRO")
	s.storagePlus = flag("PRO_STORAGE")
	s.metrics = flag("METRICS")
	hook := flag("WEBHOOK")
	if s.sales && (!s.syncPlans || !s.features || mode == "production" || !s.local && !hook) || s.storagePlus && !s.local {
		panic("unapproved sale or capacity")
	}
	if s.local {
		s.scope = "local"
		s.environment = "sandbox"
		s.project = "local"
		s.apps = map[string]string{"local": "synthetic"}
		if hook && !s.worker {
			s.secret = must("RC_WEBHOOK")
			if len(s.secret) < 43 {
				panic("short webhook secret")
			}
		}
		return
	}
	if !hook && !s.syncPlans && !s.features {
		return
	}
	if mode != "staging" {
		panic("production provider not approved")
	}
	s.environment = "sandbox"
	s.project = must("RC_STAGING_PROJECT")
	ident := regexp.MustCompile("^[a-zA-Z0-9]{4,80}$")
	if !ident.MatchString(s.project) || !strings.HasPrefix(s.project, "proj") {
		panic("invalid provider project")
	}
	s.apps = map[string]string{}
	s.products = map[string]string{}
	for _, platform := range []string{"IOS", "ANDROID"} {
		app := must("RC_" + platform + "_APP")
		if !ident.MatchString(app) || !strings.HasPrefix(app, "app") {
			panic("invalid provider app")
		}
		s.apps[app] = map[string]string{"IOS": "app_store", "ANDROID": "play_store"}[platform]
		for _, cycle := range []string{"MONTHLY", "ANNUAL"} {
			product := must("RC_" + platform + "_" + cycle)
			if !ident.MatchString(product) || !strings.HasPrefix(product, "prod") {
				panic("invalid product")
			}
			s.products[product] = app
		}
	}
	if len(s.apps) != 2 || len(s.products) != 4 {
		panic("duplicate provider configuration")
	}
	s.scope = fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprint(mode, s.project, s.apps, s.products))))
	if hook && !s.worker {
		s.secret = must("RC_WEBHOOK")
		if len(s.secret) < 43 {
			panic("short webhook secret")
		}
	}
	if s.syncPlans && s.worker {
		s.readKey = must("RC_READ")
		if !strings.HasPrefix(s.readKey, "sk_") {
			panic("restricted read key required")
		}
	}
}

type plan struct {
	State     string     `json:"state"`
	Checked   *time.Time `json:"checked,omitempty"`
	Until     *time.Time `json:"until,omitempty"`
	Pro       bool       `json:"pro"`
	Limit     int        `json:"limit"`
	Consent   bool       `json:"consent"`
	Revision  int        `json:"revision"`
	Metrics   bool       `json:"metrics"`
	Sales     bool       `json:"sales"`
	Sync      bool       `json:"sync"`
	Pending   bool       `json:"pending"`
	Synthetic bool       `json:"synthetic"`
}

func (q *request) policy() plan {
	p := plan{Limit: quota, State: "free", Sales: q.sales, Sync: q.syncPlans, Metrics: q.metrics, Synthetic: q.local}
	var hold bool
	check(q.row(`select coalesce(b.state,'free'),b.checked,b.valid_until,coalesce(b.hold or b.scope<>$2,false),
 coalesce(b.failures>0 or b.due<=clock_timestamp() or b.lease is not null,false),coalesce(c.consent,false),coalesce(c.rev,0)
 from account a left join billing b on b.owner=a.id left join preference c on c.owner=a.id where a.id=$1 and a.state='active'`, q.owner, q.scope).Scan(&p.State, &p.Checked, &p.Until, &hold, &p.Pending, &p.Consent, &p.Revision))
	now := q.now()
	if hold {
		// Never present an old project mapping as a new customer or leak its
		// verification dates. Recovery requires operator reconciliation.
		p.State = "review"
		p.Checked, p.Until, p.Pending = nil, nil, false
		p.Sales = false
		p.Sync = false
	} else if one(p.State, "active|grace|nonrenewing") {
		if !p.Until.After(now) {
			p.State = "ended"
		} else if p.Checked.After(now) || now.Sub(*p.Checked) >= 24*time.Hour {
			p.State = "stale"
		} else {
			p.Pro = q.features
			if q.storagePlus && q.local {
				p.Limit = 250000000
			}
		}
	}
	return p
}
func (q *request) requirePro() {
	if !q.policy().Pro {
		fail(409, "Pro verification required. Your saved work remains available.")
	}
}

type planCommand struct {
	Action string
	Rev    *int
	Op     string
}

func (q *request) planAction() any {
	var a planCommand
	q.decode(&a)
	q.begin()
	defer q.finish()
	q.lock()
	p := q.policy()
	if one(a.Action, "optIn|optOut") {
		require(a.Rev != nil && (p.Metrics || a.Action == "optOut"))
		want := a.Action == "optIn"
		require(*a.Rev >= 0)
		if *a.Rev != p.Revision {
			if *a.Rev+1 == p.Revision && p.Consent == want {
				return M{"plan": p}
			}
			fail(409, "Preference changed. Refresh first.")
		}
		q.exec("insert into preference(owner,consent) values($1,$2) on conflict(owner) do update set consent=excluded.consent,rev=preference.rev+1", q.owner, want)
		if !want {
			q.exec("delete from milestone where owner=$1", q.owner)
		}
		return M{"plan": q.policy()}
	}
	if !p.Sync {
		fail(403, "Verification paused")
	}
	require(one(a.Action, "identify|refresh") || q.local && one(a.Action, "simulate|cancel|refund|defer"))
	q.count(q.owner+":refresh", 40)
	if !q.local {
		var blocked bool
		check(q.row("select not exists(select from billing where owner=$1) and (select count(requested) from provider_cleanup)>=50", q.owner).Scan(&blocked))
		if blocked {
			fail(503, "New billing accounts paused")
		}
	}
	q.exec("insert into billing(owner,scope) values($1,$2) on conflict(owner) do nothing", q.owner, q.scope)
	var id string
	check(q.row("select customer from billing where owner=$1 and scope=$2 and not hold", q.owner, q.scope).Scan(&id))
	if a.Action == "identify" {
		return M{"plan": q.policy(), "identity": id}
	}
	if a.Action != "refresh" {
		require(q.local && uuid.MatchString(a.Op))
		hash := sha256.Sum256([]byte("local/" + a.Action))
		var prev []byte
		e := q.row("select digest from operation where owner=$1 and id=$2", q.owner, a.Op).Scan(&prev)
		if e == nil {
			if string(prev) != string(hash[:]) {
				fail(409, "Operation reused")
			}
			return M{"plan": p}
		}
		if e != pgx.ErrNoRows {
			check(e)
		}
		q.exec("insert into operation values($1,$2,$3)", q.owner, a.Op, hash[:])
		switch a.Action {
		case "simulate":
			require(q.sales)
			q.exec("insert into sandbox_purchase values($1,$2,true) on conflict(owner) do update set ends=excluded.ends,renew=true", q.owner, q.now().Add(30*24*time.Hour))
		case "cancel":
			q.exec("update sandbox_purchase set renew=false where owner=$1", q.owner)
		case "refund":
			q.exec("update sandbox_purchase set ends=null,renew=false where owner=$1", q.owner)
		case "defer":
			return M{"plan": p}
		}
	}
	// Fence an in-flight result. Its lease remains until expiry to avoid concurrent lookups.
	q.exec("update billing set due=least(due,clock_timestamp()),generation=generation+1 where owner=$1 and failures=0 and (due>clock_timestamp() or lease is not null)", q.owner)
	return M{"plan": q.policy()}
}
func (q *request) planExport() any {
	q.begin()
	defer q.finish()
	q.activeRead()
	var days []byte
	check(q.row("select coalesce(jsonb_agg(jsonb_build_object('day',day,'event',event) order by day,event),'[]') from milestone where owner=$1", q.owner).Scan(&days))
	return M{"plan": q.policy(), "events": json.RawMessage(days)}
}

// Independent best effort after commit. Never retain a target identifier.
func (q *request) measure(event string) {
	if !q.metrics || event == "" || q.tx != nil {
		return
	}
	ctx, cancel := context.WithTimeout(q, 100*time.Millisecond)
	defer cancel()
	tx, e := q.db.Begin(ctx)
	if e != nil {
		return
	}
	defer tx.Rollback(context.Background())
	if tx.QueryRow(ctx, "select id from account where id=$1 and state='active' for share", q.owner).Scan(new(string)) != nil {
		return
	}
	_, e = tx.Exec(ctx, `insert into milestone(owner,event)
 select a.id,$2 from account a join preference p on p.owner=a.id
 where a.id=$1 and a.state='active' and p.consent on conflict do nothing`, q.owner, event)
	if e == nil {
		_ = tx.Commit(ctx)
	}
}
