package main

import (
	"bytes"
	"crypto/sha256"
	scale "golang.org/x/image/draw"
	"golang.org/x/image/font"
	"golang.org/x/image/font/basicfont"
	"golang.org/x/image/math/fixed"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"io"
	"regexp"
	"strings"
)

func (q *request) story() {
	var input struct {
		Title  string
		Photos []struct {
			ID, Photo string
			Rev       int
		}
	}
	q.decode(&input)
	require(len(input.Photos) >= 1 && len(input.Photos) <= 3 && regexp.MustCompile("^[ -~]{1,48}$").MatchString(input.Title) && strings.TrimSpace(input.Title) != "")
	type source struct {
		key  string
		sum  []byte
		size int
	}
	sources := []source{}
	seen := map[string]bool{}
	q.begin()
	q.lock()
	q.requirePro()
	for _, p := range input.Photos {
		require(uuid.MatchString(p.ID) && uuid.MatchString(p.Photo) && p.Rev > 0 && !seen[p.Photo])
		seen[p.Photo] = true
		var s source
		check(q.row(`select object_id,poster_hash,bytes from asset a join record r on (r.owner,r.id)=(a.owner,a.target)
 where a.owner=$1 and r.id=$2 and r.rev=$3 and a.id=$4 and a.status='ready' and not a.video and not staged and content_hash is not null and poster_hash is not null`, q.owner, p.ID, p.Rev, p.Photo).Scan(&s.key, &s.sum, &s.size))
		sources = append(sources, s)
	}
	q.count("stories", 200)
	q.count(q.owner+":stories", 10)
	q.charge(q.owner+":downloadKB", 3000, 300000)
	q.charge("downloadKB", 3000, 5000000)
	q.commit()
	select {
	case q.slots <- struct{}{}:
		defer func() { <-q.slots }()
	default:
		fail(503, "Media busy")
	}
	paper := image.NewRGBA(image.Rect(0, 0, 768, 132+460*len(sources)))
	draw.Draw(paper, paper.Bounds(), image.NewUniform(color.RGBA{250, 245, 235, 255}), image.Point{}, draw.Src)
	title := image.NewRGBA(image.Rect(0, 0, 350, 18))
	d := font.Drawer{Dst: title, Src: image.NewUniform(color.RGBA{142, 57, 31, 255}), Face: basicfont.Face7x13, Dot: fixed.P(0, 14)}
	d.DrawString(input.Title)
	scale.NearestNeighbor.Scale(paper, image.Rect(36, 40, 736, 76), title, title.Bounds(), draw.Over, nil)
	for i, s := range sources {
		f, e := q.files.get(q, s.key+".jpg")
		check(e)
		data, e := io.ReadAll(io.LimitReader(f, int64(min(s.size, 300000)+1)))
		f.Close()
		check(e)
		hash := sha256.Sum256(data)
		if len(data) > min(s.size, 300000) || !bytes.Equal(hash[:], s.sum) {
			fail(503, "Preview unavailable")
		}
		photo, e := jpeg.Decode(bytes.NewReader(data))
		check(e)
		w, h := photo.Bounds().Dx(), photo.Bounds().Dy()
		ratio := min(696/float64(w), 432/float64(h))
		x, y := int(ratio*float64(w)/2), int(ratio*float64(h)/2)
		cy := 316 + i*460
		scale.CatmullRom.Scale(paper, image.Rect(384-x, cy-y, 384+x, cy+y), photo, photo.Bounds(), draw.Src, nil)
	}
	var out bytes.Buffer
	check(jpeg.Encode(&out, paper, &jpeg.Options{Quality: 90}))
	require(out.Len() <= 2000000)
	q.w.Header().Set("Content-Type", "image/jpeg")
	q.w.Write(out.Bytes())
}
