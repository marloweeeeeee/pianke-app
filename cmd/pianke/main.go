package main

import (
	"context"
	"embed"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/marloweeeeeee/pianke-app/internal/database"
	"github.com/marloweeeeeee/pianke-app/internal/httpapi"
	"github.com/marloweeeeeee/pianke-app/internal/identity"
	"github.com/marloweeeeeee/pianke-app/internal/journal"
)

//go:embed all:web
var web embed.FS
var revision = "dev"

const version = "v1.0.0-rc.5"

func validOrigin(s string) bool {
	u, err := url.Parse(s)
	return err == nil && u.Scheme == "https" && u.Hostname() != "" && s == "https://"+u.Host && !strings.ContainsAny(u.Host, "*\\") && u.User == nil
}
func readPassword() string {
	b, err := io.ReadAll(io.LimitReader(os.Stdin, 515))
	pass := strings.TrimSuffix(strings.TrimSuffix(string(b), "\n"), "\r")
	if err != nil || strings.ContainsAny(pass, "\r\n") {
		log.Fatal("expected one password line on stdin")
	}
	return pass
}
func main() {
	dir := flag.String("data", "var", "private data directory")
	listen := flag.String("listen", "127.0.0.1", "IPv4 bind address (127.0.0.1 or 0.0.0.0 for containers)")
	port := flag.Int("port", 5231, "HTTP port")
	origin := flag.String("origin", "", "exact HTTPS origin behind a local TLS proxy")
	initOwner := flag.String("init-owner", "", "create owner from a password on stdin, then exit")
	show := flag.Bool("version", false, "show version and revision")
	archive := flag.String("import-zip", "", "verify and rebuild a Pianke archive in a new directory")
	dry := flag.Bool("dry-run", false, "verify import without publishing")
	rp := flag.String("v2-rp", "", "opt in to original WebAuthn hostname only")
	legacy := flag.String("import-v2", "", "frozen V2 SQLite snapshot")
	root := flag.String("v2-root", "", "V2 copied media root")
	prefix := flag.String("v2-prefix", "", "original absolute V2 data path")
	flag.Parse()
	if *listen != "127.0.0.1" && *listen != "0.0.0.0" {
		log.Fatal("invalid listen address")
	}
	dataSelected := false
	flag.Visit(func(f *flag.Flag) {
		if f.Name == "import-v2" && *legacy == "" {
			log.Fatal("missing V2 snapshot")
		}
		if f.Name == "data" {
			dataSelected = true
		}
		if f.Name == "import-zip" && *archive == "" {
			log.Fatal("missing archive")
		}
		if f.Name == "origin" && *origin == "" {
			log.Fatal("empty HTTPS origin")
		}
		if f.Name == "init-owner" && *initOwner == "" {
			log.Fatal("missing owner name")
		}
	})
	if flag.NArg() != 0 {
		log.Fatal("unexpected command arguments")
	}
	build := version + " " + revision
	if *show {
		fmt.Println(build)
		return
	}
	if *legacy != "" {
		if *archive != "" || !dataSelected || *dir == "" || *initOwner == "" || *origin != "" {
			log.Fatal("use -import-v2 with -init-owner and new -data")
		}
		pass := ""
		if !*dry {
			pass = readPassword()
		}
		report, err := journal.ImportV2(journal.V2Options{Source: *legacy, RP: *rp, Target: *dir, Root: *root, Prefix: *prefix, Name: *initOwner, Password: pass, Dry: *dry})
		json.NewEncoder(os.Stdout).Encode(report)
		if err != nil {
			log.Fatal(err)
		}
		return
	}
	if *rp != "" || *prefix != "" || *root != "" {
		log.Fatal("expected -import-v2")
	}
	if *archive != "" || *dry {
		if *archive == "" || *initOwner == "" || *origin != "" || !dataSelected || *dir == "" {
			log.Fatal("use -import-zip with -init-owner and a new -data directory")
		}
		pass := ""
		if !*dry {
			pass = readPassword()
		}
		if err := journal.Import(*archive, *dir, *initOwner, pass, *dry); err != nil {
			log.Fatal(err)
		}
		if *dry {
			fmt.Println("archive verified; no volume published")
		} else {
			fmt.Println("new volume ready")
		}
		return
	}
	if *origin != "" && !validOrigin(*origin) {
		log.Fatal("expected https://hostname without a trailing slash")
	}
	if *origin != "" && *initOwner == "" {
		if _, err := os.Stat(filepath.Join(*dir, "pianke.db")); err != nil {
			log.Fatal("missing instance: verify data directory or initialize with -init-owner first")
		}
	}
	ui, err := fs.Sub(web, "web")
	if err != nil {
		log.Fatal(err)
	}
	if _, err = fs.Stat(ui, "index.html"); err != nil {
		log.Fatal("build the web client first")
	}
	media := filepath.Join(*dir, "objects")
	if err = os.MkdirAll(media, 0700); err != nil {
		log.Fatal(err)
	}
	// The offline snapshot tool takes the same exclusive directory lock.
	volume, err := os.Open(*dir)
	if err != nil {
		log.Fatal(err)
	}
	defer volume.Close()
	if syscall.Flock(int(volume.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		log.Fatal("volume locked or locking unavailable")
	}
	db, err := database.Open(*dir)
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	auth := identity.Service{DB: db}
	if *initOwner != "" {
		pass := readPassword()
		if err = auth.Initialize(*initOwner, pass); err != nil {
			log.Fatal(err)
		}
		fmt.Println("owner initialized")
		return
	}
	if *origin != "" {
		if ready, err := auth.Ready(); err != nil || !ready {
			log.Fatal("HTTPS mode requires an initialized owner")
		}
	}
	listener, err := net.Listen("tcp4", fmt.Sprintf("%s:%d", *listen, *port))
	if err != nil {
		log.Fatal(err)
	}
	// A container bind address is never a trusted browser origin.
	addr := fmt.Sprintf("http://127.0.0.1:%d", listener.Addr().(*net.TCPAddr).Port)
	if *origin == "" {
		*origin = addr
	}
	server := http.Server{Handler: iconHandler(httpapi.New(*origin, build, ui, db, media)), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 2 * time.Minute, IdleTimeout: time.Minute, WriteTimeout: 3 * time.Minute, MaxHeaderBytes: 32768}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	done := make(chan struct{})
	go func() {
		<-ctx.Done()
		timeout, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		if err := server.Shutdown(timeout); err != nil {
			server.Close()
		}
		close(done)
	}()
	fmt.Println(addr)
	if err = server.Serve(listener); err != http.ErrServerClosed {
		log.Fatal(err)
	}
	<-done
}
