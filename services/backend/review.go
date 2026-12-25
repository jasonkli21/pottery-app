package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"io"
	"os"
	"path/filepath"
	"time"
)

// One command per invocation, JSON from stdin. Never emit a preview, a key
// or driver errors on stdout/stderr. Use a fresh private folder for evidence.
func review(local bool, cfg *pgxpool.Config) (ok bool) {
	defer func() {
		if recover() != nil {
			ok = false
		}
	}()
	if env("MODERATION") != "on" {
		return false
	}
	if !local && (cfg.ConnConfig.User != "clayday_moderator" || cfg.ConnConfig.Password == "" ||
		env("APPROVED_REVIEW_HOST") != cfg.ConnConfig.Host || env("REVIEW_ENV") != env("MODE")) {
		return false
	}
	var c struct {
		Action, ID, Op, Reason string
		Rev, Page              int
	}
	d := json.NewDecoder(io.LimitReader(os.Stdin, 2048))
	d.DisallowUnknownFields()
	check(d.Decode(&c))
	require(d.Decode(new(any)) == io.EOF && c.Page >= 0 && c.Page < 5000)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	db, e := pgxpool.NewWithConfig(ctx, cfg)
	check(e)
	defer db.Close()
	require(schemaReady(ctx, db))
	if c.Action == "queue" || c.Action == "file" {
		dir := must("REVIEW_DIR")
		info, e := os.Lstat(dir)
		check(e)
		require(info.IsDir() && info.Mode().Perm()&0077 == 0)
		var out []byte
		name := "queue.json"
		if c.Action == "queue" {
			require(c.ID == "" || uuid.MatchString(c.ID))
			check(db.QueryRow(ctx, `select coalesce(jsonb_agg(to_jsonb(x)),'[]') from
 (select * from review_inbox where case when $1::text='' then state='pending' or reports is not null else id::text=$1 end
 order by (reports is not null) desc,changed,id limit 12 offset $2) x`, c.ID, 12*c.Page).Scan(&out))
		} else {
			require(uuid.MatchString(c.ID))
			var k string
			var hash, poster []byte
			var size int
			var video bool
			check(db.QueryRow(ctx, "select * from preview_pair($1)", c.ID).Scan(&k, &video, &size, &hash, &poster))
			var store storage
			if local {
				store = disk(must("OBJECT_DIR"))
			} else {
				store = bucket()
			}
			verified := func(key string, want []byte, limit int) []byte {
				f, e := store.get(ctx, key)
				check(e)
				defer f.Close()
				data, e := io.ReadAll(io.LimitReader(f, int64(min(limit, size))+1))
				check(e)
				digest := sha256.Sum256(data)
				require(len(data) > 0 && len(data) <= min(limit, size) && bytes.Equal(want, digest[:]))
				return data
			}
			out = verified(k, hash, 25000000)
			thumb := verified(k+".jpg", poster, 300000)
			require(len(out)+len(thumb) == size)
			writeEvidence(dir, "poster.jpg", thumb)
			name = "preview.jpg"
			if video {
				name = "preview.mp4"
			}
		}
		writeEvidence(dir, name, out)
	} else {
		require(uuid.MatchString(c.ID) && uuid.MatchString(c.Op) && c.Rev > 0)
		if one(c.Action, "approve|restore") && !posting() {
			return false
		}
		_, e = db.Exec(ctx, "select decide($1,$2,$3,$4,$5)", c.Op, c.ID, c.Rev, c.Action, c.Reason)
		check(e)
	}
	fmt.Println("Review command completed")
	return true
}

func writeEvidence(dir, name string, out []byte) {
	dest, e := os.OpenFile(filepath.Join(dir, name), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	check(e)
	_, e = dest.Write(out)
	check(e)
	check(dest.Close())
}
