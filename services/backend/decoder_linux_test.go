package main

import (
	"bytes"
	"context"
	"image/jpeg"
	"os"
	"os/exec"
	"testing"
)

// Exercise the cleared environment and prlimit wrapper used in the Linux
// service. A low-complexity boundary sample isn't a worst-case CPU test.
func TestConstrainedClip(t *testing.T) {
	for _, tool := range []string{"/usr/bin/prlimit", "/usr/bin/ffmpeg", "/usr/bin/ffprobe"} {
		if _, err := os.Stat(tool); os.IsNotExist(err) {
			t.Skipf("host lacks image tool at %s", tool)
		}
	}
	t.Setenv("K_SERVICE", "decoder-test")
	file := t.TempDir() + "/sample.mp4"
	if b, err := exec.Command("/usr/bin/ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=size=1920x1080:duration=30:rate=1",
		"-f", "lavfi", "-i", "anullsrc=duration=30", "-c:v", "libx264", "-threads", "2", "-c:a", "aac", file).CombinedOutput(); err != nil {
		t.Fatalf("boundary fixture: %v %s", err, b)
	}
	raw, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	out, poster := clip(t.Context(), raw)
	if _, err := jpeg.DecodeConfig(bytes.NewReader(poster)); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, out, 0600); err != nil {
		t.Fatal(err)
	}
	codecs, err := exec.Command("/usr/bin/ffprobe", "-v", "error", "-show_entries", "stream=codec_name", "-of", "csv=p=0", file).Output()
	if err != nil || string(codecs) != "h264\n" {
		t.Fatalf("expected silent H.264, got %q (%v)", codecs, err)
	}
	for _, tc := range []struct {
		name   string
		input  []byte
		status int
	}{
		{"truncated", raw[:64], 422}, {"cancelled", raw, 503},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			if tc.name == "cancelled" {
				cancel()
			}
			defer func() {
				if p, ok := recover().(problem); !ok || p.code != tc.status {
					t.Errorf("expected %d, got %+v", tc.status, p)
				}
			}()
			clip(ctx, tc.input)
		})
	}
}
