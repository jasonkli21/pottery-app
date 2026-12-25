package main

import (
	"strconv"
	"strings"
	"time"
)

type application struct {
	ID     string
	Rev    int
	Fields []string
	Checks []struct {
		Step      int
		Due, Zone string
	}
}

func validatePreset(b fields) {
	for k := range b {
		require(one(k, "title|type|clay|glaze|technique|step1|step2|step3|hours1|hours2|hours3"))
	}
	for i := 1; i <= 3; i++ {
		n := strconv.Itoa(i)
		step := strings.TrimSpace(b["step"+n])
		require(len(step) <= 200)
		if step == "" {
			require(i != 1 && b["hours"+n] == "" && b["step"+strconv.Itoa(i+1)] == "")
		}
		if v := b["hours"+n]; v != "" {
			h, e := strconv.Atoi(v)
			require(e == nil && h >= 0 && h <= 2160)
		}
	}
}
func (q *request) apply(a *application, target string, b fields) {
	q.requirePro()
	require(uuid.MatchString(a.ID) && a.Rev > 0 && len(a.Fields) <= 4 && len(a.Checks) <= 3 && len(a.Fields)+len(a.Checks) > 0)
	var src fields
	var rev, n int
	check(q.row("select body,rev from record where owner=$1 and id=$2 and kind='preset'", q.owner, a.ID).Scan(&src, &rev))
	if rev != a.Rev {
		fail(409, "Preset changed. Review again.")
	}
	for _, k := range a.Fields {
		require(one(k, "type|technique|clay|glaze") && src[k] != "")
		if b[k] != "" {
			fail(409, "Only empty fields may be filled")
		}
		b[k] = src[k]
	}
	check(q.row("select count(*) from record where owner=$1", q.owner).Scan(&n))
	if len(a.Checks) > 0 && n+len(a.Checks) > 998 {
		fail(429, "Not enough journal space")
	}
	seen := map[int]bool{}
	for _, c := range a.Checks {
		require(c.Step >= 1 && c.Step <= 3 && !seen[c.Step])
		seen[c.Step] = true
		task := fields{"title": src["step"+strconv.Itoa(c.Step)], "zone": c.Zone, "due": c.Due, "status": "open"}
		valid(task, "task")
		due, e := time.Parse(time.RFC3339, c.Due)
		require(e == nil && due.After(q.now()) && due.Before(q.now().Add(366*24*time.Hour)))
		var duplicate bool
		check(q.row("select exists(select from record where owner=$1 and parent=$2 and kind='task' and body->>'title'=$3 and due is not null)", q.owner, target, task["title"]).Scan(&duplicate))
		if duplicate {
			fail(409, "An open check has that name. Skip it or rename the step.")
		}
		q.count(q.owner+":tasks", 60)
		q.exec("insert into record(owner,id,parent,kind,body,due) values($1,gen_random_uuid(),$2,'task',$3,$4)", q.owner, target, task, due)
	}
}
