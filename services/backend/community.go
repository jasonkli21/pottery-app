package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"github.com/jackc/pgx/v5"
	"regexp"
	"strconv"
	"strings"
)

type discovery struct {
	View, ID, Before, Search, Filter, Value string
}

type selection struct {
	ID    string
	Rev   int
	Media []string
}
type socialChange struct {
	Op, Action, ID, Handle, Reason, Cover string
	Rev, Terms                            int
	Snapshot                              fields
	Sources                               []selection
	Uploads                               []string
}

func socialOpen() bool { return env("COMMUNITY") == "on" }
func posting() bool {
	return socialOpen() && env("SOCIAL_WRITE") == "on" && env("PUBLISH") == "on" && env("MODERATION") == "on"
}
func paused() { fail(403, "Community access paused. Your private studio is available.") }
func (q *request) socialLock() {
	q.exec("select pg_advisory_xact_lock(403)")
	q.lock()
}
func (q *request) participant(write bool) {
	var ok bool
	check(q.row("select not suspended and ($2::bool=false or (coalesce(terms,0)=1 and eligible(id,id))) from account where id=$1 and state='active'", q.owner, write).Scan(&ok))
	if !ok {
		fail(403, "An active, reviewed maker profile and current terms are required.")
	}
}

const filterKeys = "type|technique|clay|glaze|cone|outcome"
const projection = `select jsonb_build_object(
 'id',p.id,'kind',p.kind,'rev',p.rev,'state',p.state,'snapshot',p.snapshot,
 'author',m.id,'authorRev',m.rev,'handle',m.handle,'mine',p.owner=$1,'cursor',p.position::text,
 'media',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'video',s.video,'step',f.step) order by slot)
 from pin f join asset s on (s.owner,s.id)=(f.owner,f.source)
 where (f.owner,f.pub)=(p.owner,p.id) and s.status='ready'),'[]'),
 'liked',exists(select from edge where owner=$1 and target=p.id and kind='like'),
 'saved',exists(select from edge where owner=$1 and target=p.id and kind='save'),
 'following',exists(select from edge where owner=$1 and target=m.id and kind='follow'),
 'followers',case when p.kind='profile' then (select count(*) from edge e where e.target=p.id and e.kind='follow' and eligible($1,e.owner) and eligible(p.owner,e.owner)) else 0 end,
 'follows',case when p.kind='profile' then (select count(*) from edge e join publication t on t.id=e.target where e.owner=p.owner and e.kind='follow' and eligible($1,t.owner) and eligible(p.owner,t.owner)) else 0 end,
 'likes',(select count(*) from edge where target=p.id and kind='like' and eligible($1,owner) and eligible(p.owner,owner)),
 'comments',(select count(*) from publication c where c.parent=p.id and visible_to($1,c)))
 from publication p join publication m on m.owner=p.owner and m.kind='profile' `

func (q *request) collect(sql string, a ...any) []json.RawMessage {
	rows, e := q.tx.Query(q, sql, a...)
	check(e)
	items, e := pgx.CollectRows(rows, pgx.RowTo[json.RawMessage])
	check(e)
	if items == nil {
		return []json.RawMessage{}
	}
	return items
}
func (q *request) browse() any {
	var d discovery
	q.decode(&d)
	require(one(d.View, "explore|following|saved|makers|profile|detail|posts|comments|mine|export|blocked"))
	require(len(d.Search) <= 64 && len(d.Value) <= 80 && !strings.ContainsRune(d.Search+d.Value, 0) && (d.Filter == "" && d.Value == "" || one(d.Filter, filterKeys)))
	direct := one(d.View, "profile|posts|detail|comments")
	require(direct && uuid.MatchString(d.ID) || !direct && d.ID == "")
	before := int64(1<<63 - 1)
	if d.Before != "" {
		v, e := strconv.ParseInt(d.Before, 10, 64)
		require(e == nil && v > 0)
		before = v
	}
	q.begin()
	own := one(d.View, "mine|export|blocked")
	if !own {
		q.count("communityAttempts", 50000)
		q.count(q.owner+":community", 1000)
		if !socialOpen() {
			paused()
		}
		q.count(q.owner+":browse", 300)
		q.count("browse", 6000)
	} else {
		if d.View == "export" {
			q.count(q.owner+":socialExport", 180)
		} else {
			q.count(q.owner+":manage", 200)
		}
	}
	// Release shared quota rows before discovery work. Recheck active state
	// after charging. Slow requests never roll back their read budget.
	q.commit()
	q.begin()
	defer q.finish()
	q.exec("set local statement_timeout='3s'")
	q.activeRead()
	var terms int
	var suspended bool
	check(q.row("select coalesce(terms,0),suspended from account where id=$1", q.owner).Scan(&terms, &suspended))
	if suspended && !own {
		paused()
	}
	out := M{"open": socialOpen() && !suspended, "posting": posting() && !suspended, "terms": terms, "schema": 2, "clips": env("SOCIAL_CLIPS") == "on" && socialOpen() && !suspended}
	self := q.collect(projection+"where p.owner=$1 and p.kind='profile'", q.owner)
	if len(self) > 0 {
		out["self"] = self[0]
	}
	if d.View == "export" && d.Before == "" || d.View == "blocked" {
		out["edges"] = q.collect(`select jsonb_build_object('action',e.kind,'id',t.id) from edge e join publication t on t.id=e.target
 where e.owner=$1 and (e.kind='block' or ($2 and visible_to($1,t))) order by e.kind,t.id limit 1050`, q.owner, d.View == "export")
	}
	where := map[string]string{
		"mine":      "p.owner=$1 and p.kind<>'profile'",
		"export":    "p.owner=$1",
		"blocked":   "false",
		"profile":   "p.id=$3 and p.kind='profile'",
		"detail":    "p.id=$3 and p.kind='post'",
		"comments":  "p.parent=$3 and p.kind='comment'",
		"posts":     "m.id=$3 and p.kind='post'",
		"makers":    "p.kind='profile'",
		"following": "p.kind='post' and exists(select from edge where owner=$1 and target=m.id and kind='follow')",
		"saved":     "p.kind='post' and exists(select from edge where owner=$1 and target=p.id and kind='save')",
		"explore":   "p.kind='post'",
	}[d.View]
	if !own {
		// Evaluate at most 50 makers even for an empty result with many
		// blocked posts. Comments additionally require their parent policy.
		where += " and p.state='live' and p.owner in (select owner from publication where kind='profile' and eligible($1,owner))"
		if d.View == "comments" {
			where += " and visible_to($1,p)"
		}
	}
	var id any
	if direct {
		id = d.ID
	}
	if d.Search != "" {
		if d.View == "makers" {
			where += " and (to_tsvector('simple',p.snapshot) @@ plainto_tsquery('simple',$4) or m.handle=lower($4))"
		} else {
			where += " and to_tsvector('simple',p.snapshot) @@ plainto_tsquery('simple',$4)"
		}
	}
	if d.Filter != "" {
		where += " and lower(p.snapshot->>$6::text)=lower($5)"
	}
	out["items"] = q.collect(projection+"where "+where+`
 and p.position<$2 and ($3::uuid is null or $3 is not null)
 and $4::text is not null and $5::text is not null and $6::text is not null order by p.position desc limit 12`, q.owner, before, id, d.Search, d.Value, d.Filter)
	return out
}

var handlePattern = regexp.MustCompile("^[a-z][a-z0-9_]{2,23}$")
var objection = regexp.MustCompile(`(?i)(https?[:/]|www[.]|@|[[:alnum:]]\.[a-z]{2,}\b|[[:cntrl:]]|[\x{202a}-\x{202e}\x{2066}-\x{2069}]|kill yourself|porn|fuck|nazi)`)

func filterText(v string, max int) {
	if len(v) > max {
		fail(422, "Shorten this field to "+strconv.Itoa(max)+" UTF-8 bytes or fewer.")
	}
	if objection.MatchString(strings.ReplaceAll(strings.ReplaceAll(v, "\n", " "), "\r", " ")) {
		fail(422, "Remove links, contact details or inappropriate language.")
	}
	for _, word := range strings.Split(env("FILTER_WORDS"), ",") {
		if word != "" && strings.Contains(strings.ToLower(v), strings.ToLower(word)) {
			fail(422, "Please revise this wording or contact support.")
		}
	}
}
func (c *socialChange) validate(kind string) {
	require(c.Snapshot != nil)
	for k, v := range c.Snapshot {
		limit := 100
		switch kind {
		case "profile":
			require(one(k, "name|bio"))
			if k == "bio" {
				limit = 480
			}
		case "comment":
			require(k == "caption")
			limit = 600
		case "post":
			require(one(k, filterKeys+"|caption|lesson|failures|atmosphere|step1|step2|step3|step4|step5|step6"))
			if k == "caption" {
				limit = 1200
			} else if strings.HasPrefix(k, "step") || one(k, "failures|lesson") {
				limit = 480
			}
		}
		v = strings.TrimSpace(v)
		filterText(v, limit)
		c.Snapshot[k] = v
	}
	if kind != "profile" {
		require(c.Snapshot["caption"] != "")
	}
}
func (q *request) socialChange() {
	c := socialChange{Rev: -1}
	q.decode(&c)
	require(uuid.MatchString(c.Op) && c.Rev >= 0 && (c.ID == "" || uuid.MatchString(c.ID)) && len(c.Sources) <= 7 && len(c.Uploads) <= 10)
	raw, _ := json.Marshal(c)
	digest := sha256.Sum256(append([]byte("social:"), raw...))
	q.begin()
	safety := one(c.Action, "withdraw|delete|report|block|unblock")
	if safety {
		q.count(q.owner+":safetyAttempts", 1200)
	} else {
		q.count(q.owner+":socialAttempts", 700)
	}
	q.commit()
	q.begin()
	defer q.finish()
	q.socialLock()
	var old []byte
	e := q.row("select digest from operation where owner=$1 and id=$2", q.owner, c.Op).Scan(&old)
	if e == nil {
		if !bytes.Equal(old, digest[:]) {
			fail(409, "Operation already used")
		}
		return
	}
	if e != pgx.ErrNoRows {
		check(e)
	}
	q.exec("insert into operation values($1,$2,$3)", q.owner, c.Op, digest[:])
	a := c.Action

	if !safety {
		if !socialOpen() || env("SOCIAL_WRITE") != "on" {
			paused()
		}
		q.participant(one(a, "post|edit|comment|like|unlike|follow|unfollow|save|unsave"))
		q.count("social", 3000)
	}
	if one(a, "profile|post|edit|comment") {
		if !posting() {
			paused()
		}
		var ok bool
		check(q.row(`select count(*)<100 and coalesce(min(changed)>now()-interval '48 hours',true)
 and (count(*) filter(where owner=$1 and kind='post')<3 or $2)
 and (select count(*) from complaint)<100 from publication where state='pending'`, q.owner, !one(a, "post|edit")).Scan(&ok))
		if !ok {
			fail(429, "Review queue full. Please try later.")
		}
	}
	if a == "terms" {
		require(c.Terms == 1 && c.Rev == 0 && c.ID == "")
		q.count(q.owner+":terms", 5)
		q.exec("update account set terms=1,accepted=now() where id=$1 and terms is distinct from 1", q.owner)
		return
	}
	if a == "unblock" {
		require(c.ID != "" && c.Rev == 0)
		q.count(q.owner+":unblock", 100)
		q.exec("delete from edge where owner=$1 and target=$2 and kind='block'", q.owner, c.ID)
		return
	}
	var kind, author, state string
	if c.ID != "" {
		predicate := "visible_to($1,p)"
		if one(a, "withdraw|delete|profile|edit") {
			predicate = "p.owner=$1"
		}
		var rev int
		check(q.row("select kind,owner,rev,state from publication p where id=$2 and "+predicate, q.owner, c.ID).Scan(&kind, &author, &rev, &state))
		if c.Rev != rev {
			fail(409, "Changed elsewhere. Refresh before continuing.")
		}
	} else {
		require(c.Rev == 0 && one(a, "profile|post"))
	}
	switch a {
	case "profile", "post", "comment", "edit":
		q.submit(c, kind, state)
	case "withdraw", "delete":
		require(a == "withdraw" && kind != "comment" || a == "delete" && kind != "profile")
		q.clearInteractions(c.ID)
		if a == "delete" {
			q.exec("delete from publication where owner=$1 and id=$2", q.owner, c.ID)
			q.releasePins()
		} else {
			require(state != "withdrawn")
			q.exec("update publication set state='withdrawn',rev=rev+1,changed=now() where owner=$1 and id=$2", q.owner, c.ID)
		}
	case "report":
		require(author != q.owner && one(c.Reason, "abuse|spam|objectionable|privacy|other"))
		var duplicate bool
		check(q.row("select exists(select from complaint where owner=$1 and target=$2 and rev=$3)", q.owner, c.ID, c.Rev).Scan(&duplicate))
		if duplicate {
			return
		}
		q.count(q.owner+":report", 10)
		q.count("reports", 500)
		q.exec("insert into complaint(owner,target,rev,reason) values($1,$2,$3,$4) on conflict do nothing", q.owner, c.ID, c.Rev, c.Reason)
	case "block":
		require(author != q.owner && kind == "profile")
		q.count(q.owner+":block", 100)
		q.exec(`delete from edge e using publication t where t.id=e.target and e.kind<>'block' and
 ((e.owner=$1 and t.owner=$2) or (e.owner=$2 and t.owner=$1))`, q.owner, author)
		q.exec("insert into edge values($1,$2,'block') on conflict do nothing", q.owner, c.ID)
	case "follow", "unfollow", "like", "unlike", "save", "unsave":
		action := strings.TrimPrefix(a, "un")
		require(action == "follow" && kind == "profile" && author != q.owner || action != "follow" && kind == "post")
		q.count(q.owner+":"+action, 100)
		if a == action {
			var ok bool
			check(q.row("select count(*)<1000 from edge where owner=$1 and kind<>'block'", q.owner).Scan(&ok))
			if !ok {
				fail(429, "Remove older bookmarks or reactions first.")
			}
			q.exec("insert into edge values($1,$2,$3) on conflict do nothing", q.owner, c.ID, action)
		} else {
			q.exec("delete from edge where owner=$1 and target=$2 and kind=$3", q.owner, c.ID, action)
		}
	default:
		require(false)
	}
}
func (q *request) clearInteractions(id string) {
	q.exec("delete from edge where target=$1 and kind<>'block'", id)
	q.exec("delete from publication where parent=$1 and kind='comment'", id)
}
func (q *request) releasePins() {
	q.exec(`insert into retired select owner,true,id from asset a where owner=$1 and target is null and status='ready' and cleanup is null and not exists(select from pin where owner=a.owner and source=a.id) on conflict do nothing`, q.owner)
	q.exec(`update asset a set status='trash',cleanup=now() where owner=$1 and target is null and status='ready' and cleanup is null
 and not exists(select from pin where owner=a.owner and source=a.id)`, q.owner)
}
func (q *request) submit(c socialChange, kind, state string) {
	a := c.Action
	var parent, handle any
	switch a {
	case "profile":
		check(q.row("select id from account where id=$1 and terms=1", q.owner).Scan(new(string)))
		q.count(q.owner+":profile", 5)
		h := strings.ToLower(strings.TrimSpace(c.Handle))
		filterText(h, 24)
		require(handlePattern.MatchString(h) && !regexp.MustCompile("admin|clayday|moderator|support|official|system|staff").MatchString(h))
		var ok bool
		check(q.row("select not exists(select from handle_hold where digest=sha256(convert_to($2::text,'UTF8'))) and not exists(select from publication where kind='profile' and (owner=$1 or handle=$2) and id::text<>$3)", q.owner, h, c.ID).Scan(&ok))
		if !ok {
			fail(409, "Handle unavailable or profile already exists.")
		}
		require(kind == "" || kind == "profile")
		if kind != "" {
			check(q.row("select id from publication where owner=$1 and id=$2 and handle=$3", q.owner, c.ID, h).Scan(new(string)))
		}
		handle = h
		require(len(c.Sources) == 0 && len(c.Uploads) <= 1 && (c.Reason != "keep" || len(c.Uploads) == 0))
	case "post", "edit":
		require(a == "post" && kind == "" || a == "edit" && kind == "post" && len(c.Sources)+len(c.Uploads) == 0)
		if a == "edit" && env("SOCIAL_CLIPS") != "on" {
			var hasClip bool
			check(q.row("select exists(select from pin f join asset s on (s.owner,s.id)=(f.owner,f.source) where f.owner=$1 and f.pub=$2 and s.video)", q.owner, c.ID).Scan(&hasClip))
			if hasClip {
				paused()
			}
		}
		q.count(q.owner+":post", 5)
	case "comment":
		var room bool
		check(q.row("select count(*)<100 from publication where parent=$1", c.ID).Scan(&room))
		if !room {
			fail(429, "This discussion is full.")
		}
		require(kind == "post" && len(c.Sources)+len(c.Uploads) == 0)
		parent = c.ID
		c.ID = ""
		q.count(q.owner+":comment", 30)
	}
	if a == "edit" {
		a = "post"
	}
	c.validate(a)
	if c.ID == "" {
		var ok bool
		check(q.row("select count(*)<1000 from publication where owner=$1", q.owner).Scan(&ok))
		if !ok {
			fail(429, "Remove older submissions first.")
		}
		check(q.row("insert into publication(owner,kind,parent,handle,snapshot) values($1,$2,$3,$4,$5) returning id", q.owner, a, parent, handle, c.Snapshot).Scan(&c.ID))
	} else {
		if state == "pending" {
			fail(409, "Wait for review or withdraw first.")
		}
		q.exec("update publication set snapshot=$3,state='pending',changed=now(),rev=rev+1 where owner=$1 and id=$2", q.owner, c.ID, c.Snapshot)
		if a == "profile" && c.Reason != "keep" {
			q.exec("delete from pin where owner=$1 and pub=$2", q.owner, c.ID)
			q.releasePins()
		}
		if a == "post" {
			q.clearInteractions(c.ID)
		}
	}
	seen := map[string]bool{}
	slot := 0
	if c.Cover != "" {
		require(uuid.MatchString(c.Cover))
		slot = 1
	}
	pin := func(id, target string, step int) {
		position := slot
		if id == c.Cover {
			position = 0
		} else {
			slot++
		}
		require(uuid.MatchString(id) && position < 10 && !seen[id])
		seen[id] = true
		var video bool
		check(q.row(`select video from asset where owner=$1 and id=$2 and status='ready'
 and octet_length(content_hash)=32 and octet_length(poster_hash)=32
 and ((not staged and target::text=$3) or (staged and $3='' and cleanup>clock_timestamp())) for update`, q.owner, id, target).Scan(&video))
		if video && (a == "profile" || env("SOCIAL_CLIPS") != "on") {
			fail(422, "Use a still image.")
		}
		q.exec("update asset set cleanup=null where owner=$1 and id=$2", q.owner, id)
		q.exec("insert into pin(owner,pub,source,slot,step) values($1,$2,$3,$4,$5)", q.owner, c.ID, id, position, step)
	}
	var root string
	for i, r := range c.Sources {
		require(uuid.MatchString(r.ID) && r.Rev > 0 && !seen["record"+r.ID])
		seen["record"+r.ID] = true
		check(q.row(`select id from record where owner=$1 and id=$2 and rev=$3 and
 (($4::text='' and kind in ('piece','test')) or (kind='entry' and parent::text=$4))`, q.owner, r.ID, r.Rev, root).Scan(new(string)))
		if i == 0 {
			root = r.ID
		}
		for _, id := range r.Media {
			pin(id, r.ID, i)
		}
	}
	for _, id := range c.Uploads {
		pin(id, "", 0)
	}
	require(c.Cover == "" || seen[c.Cover])
}
