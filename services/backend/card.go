package main

import (
	"bytes"
	"golang.org/x/image/font"
	"golang.org/x/image/font/basicfont"
	"golang.org/x/image/math/fixed"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
)

// Only called for the author's own approved still. Re-encode from pixels.
func progressCard(data []byte, handle string) []byte {
	src, e := jpeg.Decode(bytes.NewReader(data))
	check(e)
	w, h := src.Bounds().Dx(), src.Bounds().Dy()
	scale := max(1, (max(w, h)+1199)/1200)
	card := image.NewRGBA(image.Rect(0, 0, max(600, w/scale+48), h/scale+108))
	paper := image.NewUniform(color.RGBA{250, 245, 235, 255})
	draw.Draw(card, card.Bounds(), paper, image.Point{}, draw.Src)
	for y := 0; y < h/scale; y++ {
		for x := 0; x < w/scale; x++ {
			card.Set((card.Bounds().Dx()-w/scale)/2+x, 24+y, src.At(x*scale, y*scale))
		}
	}
	line := image.NewRGBA(image.Rect(0, 0, 288, 18))
	draw.Draw(line, line.Bounds(), paper, image.Point{}, draw.Src)
	d := font.Drawer{Dst: line, Src: image.NewUniform(color.RGBA{150, 63, 38, 255}), Face: basicfont.Face7x13, Dot: fixed.P(0, 14)}
	d.DrawString("CLAYDAY  /  @" + handle)
	for y := 0; y < 36; y++ {
		for x := 0; x < 576; x++ {
			card.Set(24+x, h/scale+48+y, line.At(x/2, y/2))
		}
	}
	var out bytes.Buffer
	check(jpeg.Encode(&out, card, &jpeg.Options{Quality: 88}))
	return out.Bytes()
}
