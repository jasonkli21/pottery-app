package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"github.com/jackc/pgx/v5"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const quota = 100000000

var uuid = regexp.MustCompile("^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$")

type fields map[string]string
type change struct {
	Op, ID, Kind, Parent string
	Rev                  int
	Delete               bool
	Body                 fields
	Apply                *application `json:",omitempty"`
}

func (q *request) me() any {
	var used int64
	q.begin()
	defer q.finish()
	q.activeRead()
	check(q.row("select coalesce(sum(bytes),0)::bigint from asset where owner=$1", q.owner).Scan(&used))
	p := q.policy()
	return M{"id": q.owner, "used": used, "limit": p.Limit, "plan": p}
}
func (q *request) list() any {
	cursor := q.r.Header.Get("X-Clayday-after")
	require(cursor == "" || uuid.MatchString(cursor))
	q.begin()
	defer q.finish()
	q.activeRead()
	if q.r.URL.Path == "/v1/export" {
		q.count(q.owner+":export", 120)
	}
	rows, e := q.tx.Query(q, `select jsonb_build_object('id',id,'kind',kind,'rev',rev,'parent',coalesce(parent::text,''),'body',body,'created',created,'updated',updated,'since',stage_since,
'media',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'video',video) order by a.created,a.id) from asset a where a.owner=r.owner and target=r.id and status='ready'),'[]'))
from record r where owner=$1 and id>coalesce(nullif($2,'')::uuid,'00000000-0000-0000-0000-000000000000'::uuid) order by id limit 100`, q.owner, cursor)
	check(e)
	items, e := pgx.CollectRows(rows, pgx.RowTo[json.RawMessage])
	check(e)
	if items == nil {
		items = []json.RawMessage{}
	}
	return M{"schema": 1, "records": items}
}
func one(s, choices string) bool {
	return !strings.Contains(s, "|") && strings.Contains("|"+choices+"|", "|"+s+"|")
}
func valid(b fields, kind string) {
	for k, v := range b {
		require(one(k, "title|note|stage|type|technique|clay|glaze|application|cone|atmosphere|dimensions|weight|outcome|failures|collection|tags|archive|event|status|due|zone|units|city|lat|lon|humidity|covered|push|suggest|dismiss|source|result|cover|lesson|step1|step2|step3|hours1|hours2|hours3") && len(v) <= 2048 && !strings.ContainsRune(v, 0))
	}
	raw, _ := json.Marshal(b)
	require(len(raw) <= 10000)
	if kind != "profile" && kind != "entry" {
		require(strings.TrimSpace(b["title"]) != "" && len(b["title"]) <= 200)
	}
	for _, k := range []string{"push", "covered", "archive", "suggest"} {
		require(b[k] == "" || one(b[k], "yes|no"))
	}
	require(b["units"] == "" || one(b["units"], "Metric|US"))
	if kind == "piece" {
		require(one(b["stage"], "Forming|Leather-hard check|Trimming|Drying|Bone-dry check|Bisque|Glazing|Glaze firing|Complete|Failed|Abandoned"))
	}
	if kind == "entry" {
		require(b["stage"] == "")
		if b["event"] != "" {
			_, e := time.Parse(time.RFC3339, b["event"])
			require(e == nil)
		}
	}
	if kind == "task" || kind == "profile" {
		z := b["zone"]
		_, e := time.LoadLocation(z)
		require(e == nil && z != "" && z != "Local")
	}
	if kind == "profile" {
		if b["lat"] != "" || b["lon"] != "" {
			lat, e := strconv.ParseFloat(b["lat"], 64)
			lon, f := strconv.ParseFloat(b["lon"], 64)
			require(e == nil && f == nil && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180)
			b["lat"] = strconv.FormatFloat(lat, 'f', 1, 64)
			b["lon"] = strconv.FormatFloat(lon, 'f', 1, 64)
		}
		if b["humidity"] != "" {
			n, e := strconv.Atoi(b["humidity"])
			require(e == nil && n >= 0 && n <= 100)
		}
	}
}
func (q *request) change() {
	c := change{Rev: -1}
	q.decode(&c)
	require(uuid.MatchString(c.Op) && uuid.MatchString(c.ID) && c.ID != "00000000-0000-0000-0000-000000000000" && c.Rev >= 0)
	q.begin()
	event := ""
	defer func() {
		if v := recover(); v != nil {
			panic(v)
		}
		q.measure(event)
	}()
	defer q.finish()
	q.lock()
	raw, _ := json.Marshal(c)
	hash := sha256.Sum256(raw)
	var old []byte
	e := q.row("select digest from operation where owner=$1 and id=$2", q.owner, c.Op).Scan(&old)
	if e == nil {
		if !bytes.Equal(old, hash[:]) {
			fail(409, "Operation already used")
		}
		return
	}
	if e != pgx.ErrNoRows {
		check(e)
	}
	q.count(q.owner+":writes", 300)
	q.exec("insert into operation values($1,$2,$3)", q.owner, c.Op, hash[:])
	require(!c.Delete || c.Apply == nil)
	if c.Kind == "media" && c.Delete {
		require(c.Rev == 0)
		q.exec("insert into retired values($1,true,$2) on conflict do nothing", q.owner, c.ID)
		q.exec("update record set body=body-'cover',rev=rev+1,updated=now() where owner=$1 and kind='piece' and body->>'cover'=$2", q.owner, c.ID)
		check(q.row("update asset set status='trash',cleanup=now() where owner=$1 and id=$2 and target is not null returning id", q.owner, c.ID).Scan(new(string)))
		return
	}
	require(one(c.Kind, "piece|task|entry|test|profile|glaze|clay|preset"))
	var rev int
	var prior fields
	var parent string
	e = q.row("select rev,body,coalesce(parent::text,'') from record where owner=$1 and id=$2 and kind=$3", q.owner, c.ID, c.Kind).Scan(&rev, &prior, &parent)
	if e != pgx.ErrNoRows {
		check(e)
	} else if c.Rev > 0 {
		fail(404, "Record removed")
	}
	if c.Rev != rev {
		fail(409, "Changed elsewhere. Review the latest copy.")
	}
	if rev > 0 && c.Kind == "entry" && prior["stage"] != "" {
		fail(409, "Stage history is permanent. Change stage on the piece.")
	}
	if c.Delete {
		require(rev > 0 && c.Kind != "profile")
		q.exec("update record set parent=null,rev=rev+1,updated=now() where owner=$1 and parent=$2 and kind='test'", q.owner, c.ID)
		q.exec("insert into retired select owner,false,id from record where owner=$1 and (id=$2 or parent=$2) on conflict do nothing", q.owner, c.ID)
		q.exec("insert into retired select owner,true,id from asset where owner=$1 and (target=$2 or target in(select id from record where owner=$1 and parent=$2)) on conflict do nothing", q.owner, c.ID)
		q.exec("update record set body=body-'cover',rev=rev+1,updated=now() where owner=$1 and kind='piece' and body->>'cover' in (select id::text from asset where owner=$1 and target=$2)", q.owner, c.ID)
		q.exec("update asset set target=null,status='trash',cleanup=now() where owner=$1 and (target=$2 or target in(select id from record where owner=$1 and parent=$2))", q.owner, c.ID)
		q.exec("delete from record where owner=$1 and parent=$2", q.owner, c.ID)
		q.exec("delete from record where owner=$1 and id=$2", q.owner, c.ID)
		return
	}
	b := c.Body
	require((b != nil) != (c.Apply != nil))
	if c.Apply != nil {
		require(c.Kind == "piece" && rev > 0 && c.Parent == "")
		q.apply(c.Apply, c.ID, prior)
		b = prior
	}
	valid(b, c.Kind)
	if c.Kind == "preset" {
		validatePreset(b)
		if rev == 0 {
			q.requirePro()
		}
	}
	if b["cover"] != "" {
		require(c.Kind == "piece" && uuid.MatchString(b["cover"]))
		check(q.row("select a.id from asset a join record r on (r.owner,r.id)=(a.owner,a.target) where a.owner=$1 and a.id=$2 and a.status='ready' and (r.id=$3 or (r.kind='entry' and r.parent=$3))", q.owner, b["cover"], c.ID).Scan(new(string)))
	}
	if c.Parent != "" {
		require(uuid.MatchString(c.Parent) && one(c.Kind, "entry|task|test"))
		check(q.row("select id from record where owner=$1 and id=$2 and kind='piece'", q.owner, c.Parent).Scan(new(string)))
	} else {
		require(c.Kind != "entry")
	}
	if rev > 0 && c.Kind == "entry" {
		require(parent == c.Parent)
	}
	var due *time.Time
	if c.Kind == "task" {
		t, e := time.Parse(time.RFC3339, b["due"])
		require(e == nil && one(b["status"], "open|done|cancelled"))
		if b["status"] == "open" {
			due = &t
		}
		q.count(q.owner+":tasks", 60)
		q.exec("delete from delivery where owner=$1 and id=$2", q.owner, c.ID)
	}
	if c.Kind == "profile" && b["push"] != "yes" {
		q.exec("delete from device where owner=$1", q.owner)
	}
	stage := c.Kind == "piece" && prior["stage"] != b["stage"]
	if rev == 0 || stage {
		var n int
		check(q.row("select count(*) from record where owner=$1", q.owner).Scan(&n))
		if n >= 998 {
			fail(429, "Journal full. Export and remove old records first.")
		}
	}
	if rev == 0 {
		q.available(c.ID, false)
		tag, e := q.tx.Exec(q, "insert into record(owner,id,kind,parent,body,due) values($1,$2,$3,nullif($4,'')::uuid,$5,$6) on conflict do nothing", q.owner, c.ID, c.Kind, c.Parent, b, due)
		check(e)
		if tag.RowsAffected() == 0 {
			fail(409, "Record already exists")
		}
	} else {
		q.exec("update record set rev=rev+1,updated=now(),stage_since=case when $6 then now() else stage_since end,parent=nullif($3,'')::uuid,body=$4,due=$5 where owner=$1 and id=$2", q.owner, c.ID, c.Parent, b, due, stage)
	}
	event = "work"
	if c.Kind == "test" {
		event = "experiment"
	}
	if stage {
		event = "stage"
		if rev == 0 {
			event = "piece"
		}
		q.exec("insert into record(owner,id,kind,parent,body) values($1,gen_random_uuid(),'entry',$2,$3)", q.owner, c.ID, fields{"stage": b["stage"]})
	}
}

func (q *request) available(id string, media bool) {
	var retired bool
	check(q.row("select exists(select from retired where owner=$1 and media=$2 and id=$3)", q.owner, media, id).Scan(&retired))
	if retired {
		fail(409, "Deleted identifier. Save as a new item.")
	}
}
