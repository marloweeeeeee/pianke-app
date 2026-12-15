package journal

import (
	"image"
	"image/jpeg"
	"os"
	"testing"
)

func BenchmarkPhonePreview(b *testing.B) {
	dir := b.TempDir()
	f, err := os.CreateTemp(dir, "phone")
	if err != nil {
		b.Fatal(err)
	}
	defer f.Close()
	img := image.NewRGBA(image.Rect(0, 0, 2560, 1920))
	for i := range img.Pix {
		img.Pix[i] = byte(i * 13)
	}
	if err = jpeg.Encode(f, img, &jpeg.Options{Quality: 88}); err != nil {
		b.Fatal(err)
	}
	b.ResetTimer()
	for b.Loop() {
		f.Seek(0, 0)
		if err := preview(f, dir+"/thumb", "jpeg"); err != nil {
			b.Fatal(err)
		}
		os.Remove(dir + "/thumb")
	}
}
