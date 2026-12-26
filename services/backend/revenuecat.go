package main

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"github.com/jackc/pgx/v5"
	"io"
	"mime"
	"net/http"
	"strings"
	"time"
)

type verifiedPlan struct {
	state, product string
	until          *time.Time
}
type subscriptions struct {
	Object string
	Next   *string `json:"next_page"`
	Items  []struct {
		Customer                              string `json:"customer_id"`
		Original                              string `json:"original_customer_id"`
		Product                               string `json:"product_id"`
		Environment, Store, Status, Ownership string
		Access                                *bool  `json:"gives_access"`
		Renew                                 string `json:"auto_renewal_status"`
		Start                                 int64  `json:"current_period_starts_at"`
		End                                   int64  `json:"current_period_ends_at"`
		Ends                                  *int64 `json:"ends_at"`
		Entitlements                          struct {
			Items []struct {
				Key string `json:"lookup_key"`
			}
		}
	}
}

func (b billingConfig) projectAccess(v subscriptions, id string, now time.Time) (verifiedPlan, bool) {
	if v.Object != "list" || v.Next != nil || v.Items == nil || len(v.Items) > 20 {
		return verifiedPlan{}, false
	}
	result := verifiedPlan{state: "ended"}
	for _, s := range v.Items {
		if s.Environment != b.environment || s.Customer != id || s.Original != id || s.Access == nil {
			return verifiedPlan{}, false
		}
		if !*s.Access {
			if one(s.Status, "unknown|incomplete") {
				return verifiedPlan{}, false
			}
			continue
		}
		app, ok := b.products[s.Product]
		if !ok || b.apps[app] != s.Store || s.Ownership != "purchased" || result.until != nil {
			return verifiedPlan{}, false
		}
		if s.Entitlements.Items == nil {
			return verifiedPlan{}, false
		}
		entitled := false
		for _, e := range s.Entitlements.Items {
			if e.Key == "clayday_pro" {
				entitled = true
			}
		}
		if !entitled {
			continue
		}
		end := s.End
		if s.Ends != nil && *s.Ends < end {
			end = *s.Ends
		}
		if s.Start <= 0 || s.Start > now.UnixMilli() || end <= now.UnixMilli() || end > now.AddDate(1, 1, 0).UnixMilli() {
			return verifiedPlan{}, false
		}
		until := time.UnixMilli(end)
		result = verifiedPlan{"active", s.Product, &until}
		switch s.Status {
		case "in_grace_period":
			result.state = "grace"
		case "active":
			if s.Renew == "will_not_renew" {
				result.state = "nonrenewing"
			} else if !one(s.Renew, "will_renew|will_change_product|has_already_renewed|will_pause|requires_price_increase_consent") {
				return verifiedPlan{}, false
			}
		default:
			return verifiedPlan{}, false
		}
	}
	return result, true
}
func (b billingConfig) get(ctx context.Context, path string, out any) bool {
	req, e := http.NewRequestWithContext(ctx, "GET", "https://api.revenuecat.com/v2/projects/"+b.project+path, nil)
	if e != nil {
		return false
	}
	req.Header.Set("Authorization", "Bearer "+b.readKey)
	client := http.Client{Transport: b.transport, Timeout: 4 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, e := client.Do(req)
	if e != nil {
		return false
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return false
	}
	raw, e := io.ReadAll(io.LimitReader(res.Body, 262145))
	return e == nil && len(raw) <= 262144 && json.Unmarshal(raw, out) == nil
}
func (q *request) lookup(id string) (verifiedPlan, bool) {
	ctx, cancel := context.WithTimeout(q, 7*time.Second)
	defer cancel()
	if q.local {
		var until *time.Time
		var renew bool
		e := q.db.QueryRow(ctx, "select ends,renew from sandbox_purchase where owner=$1", q.owner).Scan(&until, &renew)
		if e != nil && e != pgx.ErrNoRows {
			return verifiedPlan{}, false
		}
		if until == nil || !until.After(q.now()) {
			return verifiedPlan{state: "ended"}, true
		}
		state := "active"
		if !renew {
			state = "nonrenewing"
		}
		return verifiedPlan{state, "synthetic", until}, true
	}
	var list subscriptions
	if !q.get(ctx, "/customers/"+id+"/subscriptions?limit=20&environment="+q.environment, &list) {
		return verifiedPlan{}, false
	}
	p, ok := q.projectAccess(list, id, q.now())
	if !ok || p.until == nil {
		return p, ok
	}
	var product struct {
		ID  string
		App string `json:"app_id"`
	}
	return p, q.get(ctx, "/products/"+p.product, &product) && product.ID == p.product && product.App == q.products[p.product]
}

func (q *request) reconcile() {
	if !q.syncPlans {
		return
	}
	var id, old string
	var gen int64
	q.begin()
	e := q.row(`with claim as (select owner from billing b join account a on a.id=b.owner
 where a.state='active' and not hold and scope=$1 and due<=clock_timestamp() and (lease is null or lease<clock_timestamp())
 order by due limit 1 for update of b skip locked)
 update billing b set lease=clock_timestamp()+interval '30 seconds',generation=generation+1 from claim c where b.owner=c.owner
 returning b.owner,customer,generation,b.state`, q.scope).Scan(&q.owner, &id, &gen, &old)
	if e == pgx.ErrNoRows {
		q.commit()
		return
	}
	check(e)
	var spent int
	e = q.row("insert into lookup_budget default values on conflict(day) do update set n=lookup_budget.n+1 where lookup_budget.n<1500 returning n").Scan(&spent)
	if e == pgx.ErrNoRows {
		q.tx.Rollback(q)
		q.tx = nil
		return
	}
	check(e)
	q.commit()
	p, ok := q.lookup(id)
	q.begin()
	// Serialize with journal/quota acceptance, then fence late replies.
	var active bool
	check(q.row("select exists(select from account where id=$1 and state='active' for update)", q.owner).Scan(&active))
	if !active {
		q.commit()
		return
	}
	var current bool
	check(q.row("select exists(select from billing where owner=$1 and generation=$2 and lease>clock_timestamp() and not hold for update)", q.owner, gen).Scan(&current))
	if !current {
		q.commit()
		return
	}
	if !ok {
		q.exec(`update billing set lease=null,due=clock_timestamp()+make_interval(secs=>least(21600,120*(1<<least(failures,8)))+random()*60),failures=least(failures+1,16) where owner=$1`, q.owner)
		q.commit()
		return
	}
	q.exec(`update billing set state=$2,product=$3,valid_until=$4,checked=$5,lease=null,failures=0,
 due=least(clock_timestamp()+interval '6 hours',$4::timestamptz) where owner=$1`, q.owner, p.state, p.product, p.until, q.now())
	q.commit()
	if p.until != nil && one(old, "pending|ended") {
		q.measure("paid")
	} else if p.until == nil && !one(old, "pending|ended") {
		q.measure("ended")
	}
}

func (q *request) webhook() {
	h := q.r.Header
	if q.secret == "" || len(h.Values("Authorization")) != 1 || subtle.ConstantTimeCompare([]byte(h.Get("Authorization")), []byte("Bearer "+q.secret)) != 1 {
		fail(401, "Unavailable")
	}
	media, _, e := mime.ParseMediaType(h.Get("Content-Type"))
	require(e == nil && media == "application/json" && q.r.URL.RawQuery == "" && !q.r.URL.ForceQuery)
	var body struct {
		Event struct {
			ID, Type, Environment string
			App                   string `json:"app_id"`
			User                  string `json:"app_user_id"`
			Original              string `json:"original_app_user_id"`
			Aliases               []string
			From                  []string `json:"transferred_from"`
			To                    []string `json:"transferred_to"`
		}
	}
	raw, e := io.ReadAll(http.MaxBytesReader(q.w, q.r.Body, 16384))
	if e != nil {
		fail(413, "Too large")
	}
	require(json.Unmarshal(raw, &body) == nil)
	a := body.Event
	require(len(a.ID) > 0 && len(a.ID) <= 128 && a.Environment == strings.ToUpper(q.environment) && q.apps[a.App] != "" && one(a.Type, "INITIAL_PURCHASE|RENEWAL|CANCELLATION|UNCANCELLATION|EXPIRATION|BILLING_ISSUE|PRODUCT_CHANGE|SUBSCRIPTION_PAUSED|SUBSCRIPTION_EXTENDED|REFUND_REVERSED|TRANSFER|SUBSCRIBER_ALIAS"))
	ids := append([]string{a.User, a.Original}, a.Aliases...)
	ids = append(append(ids, a.From...), a.To...)
	require(len(ids) <= 12)
	known := []string{}
	ambiguous := one(a.Type, "TRANSFER|SUBSCRIBER_ALIAS")
	for _, id := range ids {
		if uuid.MatchString(id) {
			if len(known) > 0 && known[0] != id {
				ambiguous = true
			}
			known = append(known, id)
		}
	}

	q.begin()
	defer q.finish()
	q.count("billingHints", 2000)
	rows, err := q.tx.Query(q, `select b.owner from billing b join account a on a.id=b.owner where customer::text=any($1) and scope=$2 and a.state='active' order by b.owner for update of a`, known, q.scope)
	check(err)
	owners, err := pgx.CollectRows(rows, pgx.RowTo[string])
	check(err)
	if len(owners) == 0 {
		q.count("unknownBilling", 2000)
		return
	}
	digest := sha256.Sum256([]byte(q.scope + "/" + a.ID))
	tag, err := q.tx.Exec(q, "insert into billing_hint(digest) values($1) on conflict do nothing", digest[:])
	check(err)
	if tag.RowsAffected() == 0 {
		return
	}
	// Even a retired customer UUID can signal an ownership conflict.
	for _, owner := range owners {
		q.exec(`update billing set generation=generation+1,hold=hold or $2,due=case when failures=0 then clock_timestamp() else due end where owner=$1`, owner, ambiguous)
	}
}
