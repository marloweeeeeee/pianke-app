package journal

import (
	"github.com/disintegration/imaging"
	"github.com/gen2brain/h265/heic"
	"golang.org/x/image/draw"
	"image"
	"image/jpeg"
	"io"
	"os"
	"sync"
)

// Use orientation for the display copy only. Originals remain byte-identical.
func preview(file *os.File, path string, format string) error {
	out, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	err = display(file, out, format, 480)
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		os.Remove(path)
	}
	return err
}

func tooLarge(c image.Config, format string) bool {
	limit := 20000000
	if format == "heic" || format == "jpeg" {
		limit = 25000000
	}
	return c.Width <= 0 || c.Height <= 0 || c.Width > limit/c.Height
}

// Bound HEIC decode memory across concurrent readers and publishers.
var heicLock sync.Mutex

func HEICView(file *os.File, out io.Writer, small bool) error {
	side := 2560
	if small {
		side = 480
	}
	return display(file, out, "heic", side)
}
func display(file *os.File, out io.Writer, format string, maxSide int) error {
	var source image.Image
	var err error
	if format == "heic" {
		heicLock.Lock()
		defer heicLock.Unlock()
		source, err = heic.Decode(file, heic.Options{AutoRotate: true, Threads: 2, FrameSizeLimit: 25000000})
	} else {
		source, err = imaging.Decode(file, imaging.AutoOrientation(true))
	}
	if err != nil {
		return Invalid
	}
	thumb := source
	bounds := source.Bounds()
	if side := max(bounds.Dx(), bounds.Dy()); side > maxSide {
		// Sample directly into the thumbnail without a full-width intermediate.
		dst := image.NewRGBA(image.Rect(0, 0, max(1, (bounds.Dx()*maxSide+side/2)/side), max(1, (bounds.Dy()*maxSide+side/2)/side)))
		draw.ApproxBiLinear.Scale(dst, dst.Bounds(), source, bounds, draw.Src, nil)
		thumb = dst
	}
	quality := 82
	if maxSide > 480 {
		quality = 88
	}
	return jpeg.Encode(out, thumb, &jpeg.Options{Quality: quality})
}
