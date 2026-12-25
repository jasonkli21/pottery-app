package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"github.com/jackc/pgx/v5"
	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
	"image"
	"image/jpeg"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"time"
)

type storage interface {
	put(context.Context, string, []byte) error
	get(context.Context, string) (io.ReadCloser, error)
	remove(context.Context, string) error
}
type disk string

func (d disk) put(_ context.Context, k string, b []byte) error {
	return os.WriteFile(filepath.Join(string(d), k), b, 0600)
}
func (d disk) get(_ context.Context, k string) (io.ReadCloser, error) {
	return os.Open(filepath.Join(string(d), k))
}
func (d disk) remove(_ context.Context, k string) error {
	e := os.Remove(filepath.Join(string(d), k))
	if os.IsNotExist(e) {
		return nil
	}
	return e
}

type r2 struct {
	*minio.Client
	name string
}

func bucket() storage {
	id := must("R2_ACCOUNT")
	if !regexp.MustCompile("^[a-f0-9]{32}$").MatchString(id) {
		panic("invalid R2 account")
	}
	c, e := minio.New(id+".r2.cloudflarestorage.com", &minio.Options{Secure: true, Region: "auto", Creds: credentials.NewStaticV4(must("R2_ACCESS"), must("R2_SECRET"), ""), BucketLookup: minio.BucketLookupPath})
	check(e)
	return r2{c, must("R2_BUCKET")}
}
func (b r2) put(ctx context.Context, k string, v []byte) error {
	_, e := b.PutObject(ctx, b.name, k, bytes.NewReader(v), int64(len(v)), minio.PutObjectOptions{DisableMultipart: true})
	return e
}
func (b r2) get(ctx context.Context, k string) (io.ReadCloser, error) {
	return b.GetObject(ctx, b.name, k, minio.GetObjectOptions{})
}
func (b r2) remove(ctx context.Context, k string) error {
	return b.RemoveObject(ctx, b.name, k, minio.RemoveObjectOptions{})
}
func mediaOK(ok bool) {
	if !ok {
		fail(422, "Use a JPEG up to 12 MP or H.264/HEVC MP4/MOV up to 1080p, 30 seconds.")
	}
}
func photo(raw []byte) ([]byte, []byte) {
	c, e := jpeg.DecodeConfig(bytes.NewReader(raw))
	mediaOK(e == nil && c.Width*c.Height <= 12000000 && c.Width <= 6000 && c.Height <= 6000)
	im, e := jpeg.Decode(bytes.NewReader(raw))
	mediaOK(e == nil)
	var main, thumb bytes.Buffer
	check(jpeg.Encode(&main, im, &jpeg.Options{Quality: 86}))
	step := (max(c.Width, c.Height) + 399) / 400
	small := image.NewRGBA(image.Rect(0, 0, (c.Width+step-1)/step, (c.Height+step-1)/step))
	for y := 0; y < c.Height; y += step {
		for x := 0; x < c.Width; x += step {
			small.Set(x/step, y/step, im.At(x, y))
		}
	}
	check(jpeg.Encode(&thumb, small, nil))
	return main.Bytes(), thumb.Bytes()
}
func clip(ctx context.Context, raw []byte) ([]byte, []byte) {
	mediaOK(len(raw) > 12 && string(raw[4:8]) == "ftyp")
	dir, e := os.MkdirTemp("", "clip")
	check(e)
	defer os.RemoveAll(dir)
	check(os.WriteFile(dir+"/in", raw, 0600))
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	run := func(bin string, args ...string) []byte {
		if env("K_SERVICE") != "" {
			args = append([]string{"--cpu=22", "--fsize=26000000", "--nofile=64", "--as=805306368", "--", "/usr/bin/" + bin}, args...)
			bin = "/usr/bin/prlimit"
		}
		cmd := exec.CommandContext(ctx, bin, args...)
		cmd.Dir = dir
		cmd.Env = []string{"HOME=" + dir}
		v, e := cmd.Output()
		if e != nil && cmd.ProcessState == nil {
			fail(503, "Media tools unavailable")
		}
		mediaOK(e == nil)
		return v
	}
	var meta struct {
		Streams []struct {
			Codec         string `json:"codec_name"`
			Width, Height int
			Duration      string
		}
		Format struct{ Duration string }
	}
	probe := func(file string) {
		meta.Streams = nil
		meta.Format.Duration = ""
		check(json.Unmarshal(run("ffprobe", "-v", "error", "-max_alloc", "67108864", "-protocol_whitelist", "file", "-f", "mov", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height,duration:format=duration", "-of", "json", file), &meta))
		mediaOK(len(meta.Streams) == 1)
		s := meta.Streams[0]
		mediaOK(one(s.Codec, "h264|hevc") && s.Width >= 64 && s.Height >= 64 && s.Width*s.Height <= 2073600 && max(s.Width, s.Height) <= 1920)
		for _, v := range []string{s.Duration, meta.Format.Duration} {
			n, e := strconv.ParseFloat(v, 64)
			mediaOK(e == nil && n > 0 && n <= 30)
		}
	}
	probe("in")
	run("ffmpeg", "-nostdin", "-v", "error", "-xerror", "-max_alloc", "67108864", "-protocol_whitelist", "file", "-f", "mov", "-threads", "2", "-i", "in", "-map", "0:v:0", "-map_metadata", "-1", "-map_chapters", "-1", "-an", "-vf", "fps=24,scale='min(960,iw)':-2:force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2", "-frames:v", "721", "-threads", "2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-maxrate", "3500k", "-bufsize", "4M", "-movflags", "+faststart", "out.mp4", "-map", "0:v:0", "-vf", "scale=320:320:force_original_aspect_ratio=decrease", "-map_metadata", "-1", "-frames:v", "1", "thumb.jpg")
	probe("out.mp4")
	a, e := os.ReadFile(dir + "/out.mp4")
	check(e)
	b, e := os.ReadFile(dir + "/thumb.jpg")
	check(e)
	return a, b
}
func (q *request) upload() {
	if env("UPLOAD") != "on" {
		fail(503, "Uploads paused")
	}
	id, target := q.r.Header.Get("X-Clayday-id"), q.r.Header.Get("X-Clayday-target")
	require(uuid.MatchString(id) && uuid.MatchString(target))
	video := q.r.Header.Get("Content-Type") == "video/mp4"
	require(video || q.r.Header.Get("Content-Type") == "image/jpeg")
	limit := 5000000
	if video {
		limit = 25000000
		if env("CLIPS") != "on" {
			fail(503, "Video paused")
		}
	}
	if q.r.ContentLength > int64(limit) {
		fail(413, "File too large")
	}
	select {
	case q.slots <- struct{}{}:
		defer func() { <-q.slots }()
	default:
		fail(503, "Media busy")
	}
	q.begin()
	q.count(q.owner+":ingress", 60)
	q.count("ingress", 1000)
	q.commit()
	raw, e := io.ReadAll(http.MaxBytesReader(q.w, q.r.Body, int64(limit)))
	if e != nil {
		fail(413, "File too large or interrupted")
	}
	hash := sha256.Sum256(raw)
	q.begin()
	q.lock()
	var key, status string
	var prior []byte
	var same bool
	e = q.row("select object_id,status,digest,coalesce(target=$3,false) and video=$4 from asset where owner=$1 and id=$2", q.owner, id, target, video).Scan(&key, &status, &prior, &same)
	if e == nil {
		if !same || !bytes.Equal(hash[:], prior) || status == "trash" {
			fail(409, "Attachment changed or removed")
		}
		if status == "ready" {
			q.commit()
			return
		}
	} else if e == pgx.ErrNoRows {
		q.available(id, true)
		check(q.row("select id from record where owner=$1 and id=$2 and kind in ('entry','test','piece')", q.owner, target).Scan(new(string)))
		q.count(q.owner+":upload", 20)
		q.exec("select pg_advisory_xact_lock(402)")
		var ok bool
		check(q.row("select coalesce(sum(bytes),0)+$2::bigint<=8000000000 and coalesce(sum(bytes) filter(where owner=$1),0)+$2::bigint<=100000000 and count(*) filter(where owner=$1 and target=$3)<12 and count(*) filter(where owner=$1)<500 from asset", q.owner, limit+300000, target).Scan(&ok))
		if !ok {
			fail(507, "Storage or attachment limit. Remove older media or wait for cleanup.")
		}
		check(q.row("insert into asset(owner,id,target,digest,bytes,video) values($1,$2,$3,$4,$5,$6) returning object_id", q.owner, id, target, hash[:], limit+300000, video).Scan(&key))
	} else {
		check(e)
	}
	q.commit()
	q.begin()
	q.lock()
	check(q.row("select status from asset where owner=$1 and id=$2 and object_id=$3 and (status='ready' or (status='pending' and created>now()-interval '15 minutes')) for update", q.owner, id, key).Scan(&status))
	if status == "ready" {
		q.commit()
		return
	}
	// No provider writes until all decoding succeeds. Drop rejected reservations
	// immediately via cleanup, keeping the charge until deletion is confirmed.
	var data, thumb []byte
	func() {
		defer func() {
			if v := recover(); v != nil {
				if err, ok := v.(problem); ok && err.code == 422 {
					q.exec("update asset set status='trash',cleanup=now() where owner=$1 and object_id=$2", q.owner, key)
					q.commit()
				}
				panic(v)
			}
		}()
		if video {
			data, thumb = clip(q, raw)
		} else {
			data, thumb = photo(raw)
		}
		mediaOK(len(data) <= limit && len(thumb) <= 300000)
	}()
	check(q.files.put(q, key, data))
	check(q.files.put(q, key+".jpg", thumb))
	mainHash, posterHash := sha256.Sum256(data), sha256.Sum256(thumb)
	q.exec("update asset set status='ready',bytes=$3,cleanup=null,content_hash=$4,poster_hash=$5 where owner=$1 and id=$2 and object_id=$6", q.owner, id, len(data)+len(thumb), mainHash[:], posterHash[:], key)
	q.commit()
}
func (q *request) download() {
	id := q.r.Header.Get("X-Clayday-id")
	require(uuid.MatchString(id))
	var k string
	var v bool
	var size int
	var mainHash, posterHash []byte
	q.begin()
	q.activeRead()
	check(q.row("select object_id,video,bytes,content_hash,poster_hash from asset where owner=$1 and id=$2 and status='ready'", q.owner, id).Scan(&k, &v, &size, &mainHash, &posterHash))
	limit := min(size, 5000000)
	if v {
		limit = min(size, 25000000)
	}
	if q.r.Header.Get("X-Clayday-thumb") == "1" {
		k += ".jpg"
		v = false
		limit = min(size, 300000)
		mainHash = posterHash
	}
	// Charge before calling storage, including retries, ranges and failed reads.
	kb := (limit + 999) / 1000
	q.charge(q.owner+":downloadKB", kb, 300000)
	q.charge("downloadKB", kb, 5000000)
	q.commit()
	f, e := q.files.get(q, k)
	check(e)
	defer f.Close()
	b := make([]byte, limit+1)
	n, e := io.ReadFull(f, b)
	if e != io.ErrUnexpectedEOF {
		fail(503, "Storage error")
	}
	b = b[:n]
	hash := sha256.Sum256(b)
	if len(b) == 0 || len(b) > limit || (mainHash != nil && !bytes.Equal(hash[:], mainHash)) {
		fail(503, "Storage error")
	}
	mime := "image/jpeg"
	if v {
		mime = "video/mp4"
	}
	q.w.Header().Set("Content-Type", mime)
	http.ServeContent(q.w, q.r, "", time.Time{}, bytes.NewReader(b))
}
