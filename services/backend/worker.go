package main

import (
	"bytes"
	"context"
	"encoding/json"
	"firebase.google.com/go/v4/auth"
	"fmt"
	"github.com/jackc/pgx/v5"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"
	"time"
)

func (q *request) device() {
	var d struct {
		Token  string
		Remove *bool
	}
	q.decode(&d)
	require(regexp.MustCompile(`^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]{4,160}\]$`).MatchString(d.Token))
	q.begin()
	defer q.finish()
	q.lock()
	require(d.Remove != nil)
	if *d.Remove {
		q.exec("delete from device where owner=$1 and token=$2", q.owner, d.Token)
		return
	}
	q.count(q.owner+":devices", 15)
	var ok bool
	check(q.row("select count(*)<5 from device where owner=$1 and token!=$2", q.owner, d.Token).Scan(&ok))
	require(ok)
	q.exec("insert into device values($1,$2) on conflict(token) do nothing", q.owner, d.Token)
	check(q.row("select exists(select from device where owner=$1 and token=$2)", q.owner, d.Token).Scan(&ok))
	if !ok {
		fail(409, "Remove this device from the previous account before enabling push.")
	}
}
func (q *request) remote(url string, data any, out any) bool {
	ctx, cancel := context.WithTimeout(q, 4*time.Second)
	defer cancel()
	method := "GET"
	var body io.Reader
	if data != nil {
		method = "POST"
		b, _ := json.Marshal(data)
		body = bytes.NewReader(b)
	}
	r, e := http.NewRequestWithContext(ctx, method, url, body)
	if e != nil {
		return false
	}
	if data != nil {
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer "+env("EXPO_TOKEN"))
	} else {
		r.Header.Set("X-Goog-Api-Key", env("WEATHER_KEY"))
	}
	res, e := (&http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}).Do(r)
	if e != nil {
		return false
	}
	defer res.Body.Close()
	return res.StatusCode == 200 && json.NewDecoder(io.LimitReader(res.Body, 65536)).Decode(out) == nil
}
func (q *request) weather() any {
	if env("WEATHER") != "on" {
		fail(503, "Weather paused")
	}
	q.begin()
	q.activeRead()
	var b fields
	check(q.row("select body from record where owner=$1 and kind='profile'", q.owner).Scan(&b))
	require(b["lat"] != "" && b["lon"] != "")
	q.count("weather", 300)
	q.count(q.owner+":weather", 10)
	q.commit()
	if q.local {
		return M{"temp": 19, "humidity": 68, "time": q.now(), "demo": true}
	}
	lat, _ := strconv.ParseFloat(b["lat"], 64)
	lon, _ := strconv.ParseFloat(b["lon"], 64)
	var result struct {
		Temperature      struct{ Degrees *float64 }
		RelativeHumidity *int
		CurrentTime      time.Time
	}
	if !q.remote(fmt.Sprintf("https://weather.googleapis.com/v1/currentConditions:lookup?location.latitude=%.1f&location.longitude=%.1f", lat, lon), nil, &result) || result.Temperature.Degrees == nil || result.RelativeHumidity == nil || result.CurrentTime.IsZero() {
		fail(503, "Outdoor conditions unavailable")
	}
	return M{"temp": result.Temperature.Degrees, "humidity": result.RelativeHumidity, "time": result.CurrentTime, "demo": false}
}

type receipt struct {
	Status, ID string
	Details    struct{ Error string }
}

func (q *request) push(token, ticket string) receipt {
	if q.local {
		if token == "ExpoPushToken[dead]" {
			return receipt{Details: struct{ Error string }{"DeviceNotRegistered"}}
		}
		if token == "ExpoPushToken[down]" {
			return receipt{}
		}
		return receipt{Status: "ok", ID: "local"}
	}
	const base = "https://exp.host/--/api/v2/push/"
	if ticket == "" {
		var out struct{ Data receipt }
		if q.remote(base+"send", M{"to": token, "title": "Clayday", "body": "A studio check is due.", "data": M{"screen": "Today"}}, &out) {
			return out.Data
		}
	} else {
		var out struct{ Data map[string]receipt }
		if q.remote(base+"getReceipts", M{"ids": []string{ticket}}, &out) {
			return out.Data[ticket]
		}
	}
	return receipt{}
}
func (q *request) deliver() bool {
	q.begin()
	defer q.finish()
	var id, owner, token, ticket string
	var tries int
	var due time.Time
	now := q.now()
	e := q.row(`select d.owner,d.id,d.token,coalesce(ticket,''),tries,r.due from delivery d join record r using(owner,id) join account a on a.id=d.owner
where wake<=$1 and generation=r.rev and r.due<=$1 and a.state='active' order by wake limit 1 for update of d,r,a skip locked`, now).Scan(&owner, &id, &token, &ticket, &tries, &due)
	if e == pgx.ErrNoRows {
		return false
	}
	check(e)
	if ticket == "" && !due.After(now.Add(-24*time.Hour)) {
		q.exec("update delivery set wake=null,state='expired' where owner=$1 and id=$2 and token=$3", owner, id, token)
		return true
	}
	res := q.push(token, ticket)
	tries++
	var wake *time.Time
	state := "failed"
	switch {
	case res.Details.Error == "DeviceNotRegistered":
		q.exec("delete from device where owner=$1 and token=$2", owner, token)
		return true
	case res.Status == "ok" && ticket != "":
		state = "received"
	case res.Status == "ok" && res.ID != "":
		state = "sent"
		ticket = res.ID
		tries = 0
		t := now.Add(15 * time.Minute)
		wake = &t
	case tries < 4:
		state = "retry"
		t := now.Add(time.Minute<<tries + time.Duration(now.Nanosecond()%30)*time.Second)
		wake = &t
	}
	q.exec("update delivery set tries=$4,ticket=$5,wake=$6,state=$7 where owner=$1 and id=$2 and token=$3", owner, id, token, tries, ticket, wake, state)
	slog.Info("delivery", "state", state)
	return true
}
func (q *request) clean() bool {
	q.begin()
	defer q.finish()
	var key, owner string
	e := q.row("select object_id,owner from asset where cleanup<=now() order by cleanup limit 1 for update skip locked").Scan(&key, &owner)
	if e == pgx.ErrNoRows {
		return false
	}
	check(e)
	for _, k := range []string{key, key + ".jpg"} {
		ctx, cancel := context.WithTimeout(q, 4*time.Second)
		err := q.files.remove(ctx, k)
		cancel()
		if err != nil {
			q.exec("update asset set status='trash',cleanup=now()+interval '10 minutes' where object_id=$1 and owner=$2", key, owner)
			slog.Warn("cleanup retry")
			return true
		}
	}
	q.exec("delete from asset where object_id=$1 and owner=$2", key, owner)
	return true
}
func (q *request) tick() {
	q.begin()
	var owner, uid string
	e := q.row("select id,subject from account where state='deleting' and retry<=now() and not exists(select from asset where owner=account.id) limit 1 for update skip locked").Scan(&owner, &uid)
	if e == nil {
		if !q.local || q.removeIdentity != nil {
			ctx, cancel := context.WithTimeout(q, 5*time.Second)
			e = q.removeIdentity(ctx, uid)
			cancel()
		}
		if e == nil || auth.IsUserNotFound(e) {
			q.exec("delete from record where owner=$1 and parent is not null", owner)
			q.exec("delete from counter where bucket like $1", owner+":%")
			q.exec("delete from account where id=$1", owner)
		} else {
			q.exec("update account set retry=now()+interval '10 minutes' where id=$1", owner)
			slog.Warn("identity cleanup retry")
		}
	} else if e != pgx.ErrNoRows {
		check(e)
	}
	q.exec("select prune_reviews()")
	q.exec("delete from lookup_budget where day<current_date-2")
	q.exec("delete from billing_hint where received<now()-interval '7 days'")
	q.exec("delete from milestone where day<current_date-90")
	q.exec("delete from counter where period<current_date-2")
	q.exec(`insert into delivery(owner,id,generation,token,wake)
select r.owner,r.id,r.rev,d.token,$1 from record r join device d using(owner) join account a on a.id=r.owner
where r.due<=$1 and r.due>$1::timestamptz-interval '1 day' and d.owner=r.owner and a.state='active'
and exists(select from record p where p.owner=r.owner and p.kind='profile' and p.body->>'push'='yes')
and not exists(select from delivery x where (x.owner,x.id,x.generation,x.token)=(r.owner,r.id,r.rev,d.token))
order by r.due limit 50 for share of r,d,a skip locked on conflict do nothing`, q.now())
	q.commit()
	for i := 0; i < 6 && q.deliver(); i++ {
	}
	// Each object may take two four-second deletes. Do not let a storage
	// outage consume the remaining tick and starve subscription verification.
	for i := 0; i < 10; i++ {
		if end, ok := q.Deadline(); ok && time.Until(end) < 17*time.Second {
			break
		}
		if !q.clean() {
			break
		}
	}
	var due, expired, failed int
	check(q.db.QueryRow(q, "select (select count(*) from delivery where wake<now()),(select count(*) from asset where cleanup<now()),(select count(*) from delivery where state='failed')").Scan(&due, &expired, &failed))
	slog.Info("backlog", "deliveries", due, "cleanup", expired, "failed", failed)
}
