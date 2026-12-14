// Command kian-fs — bridge JSON via stdio untuk fsutil.
//
// Protokol: satu request JSON per baris di stdin, satu response JSON per baris
// di stdout. Dipakai JS (src/utils/fs.js) buat delegasi ke Go.
//
// Request:  {"op":"isSafePath","target":"x.txt"}
//           {"op":"readFileSafe","target":"x.txt"}
//           {"op":"readFileRange","target":"x.txt","offset":1,"limit":400}
//           {"op":"listDirSafe","target":"."}
//           {"op":"loadAgentMd"}
// Response: {"ok":true,"result":...} atau {"ok":false,"error":"..."}
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"

	"github.com/Kian1904/KIANNNNN/core-go/internal/compactionutil"
	"github.com/Kian1904/KIANNNNN/core-go/internal/diffutil"
	"github.com/Kian1904/KIANNNNN/core-go/internal/fsutil"
	"github.com/Kian1904/KIANNNNN/core-go/internal/indexutil"
	"github.com/Kian1904/KIANNNNN/core-go/internal/safetyutil"
	"github.com/Kian1904/KIANNNNN/core-go/internal/shieldutil"
)

type request struct {
	Op         string `json:"op"`
	Target     string `json:"target"`
	Offset     int    `json:"offset"`
	Limit      int    `json:"limit"`
	OldContent string `json:"oldContent"`
	NewContent string `json:"newContent"`
	Text       string   `json:"text"`
	Source     string   `json:"source"`
	Origin     string   `json:"origin"`
	A          string   `json:"a"`
	B          string   `json:"b"`
	Name       string   `json:"name"`
	Candidates []string `json:"candidates"`
	Files      []string `json:"files"`

	// compaction
	History    []compactionutil.Entry `json:"history"`
	KeepRecent int                    `json:"keepRecent"`
	MaxContent int                    `json:"maxContent"`
	MaxTotal   int                    `json:"maxTotal"`

	// indexer
	Root string   `json:"root"`
	Exts []string `json:"exts"`
	Ext  string   `json:"ext"`

	// shared
	Query string `json:"query"`
}

func main() {
	root := os.Getenv("KIAN_WORKSPACE")
	if root == "" {
		root, _ = os.Getwd()
	}
	ws := fsutil.NewWorkspace(root)

	in := bufio.NewScanner(os.Stdin)
	in.Buffer(make([]byte, 0, 64*1024), 16*1024*1024)
	out := bufio.NewWriter(os.Stdout)
	defer out.Flush()

	for in.Scan() {
		line := in.Bytes()
		if len(line) == 0 {
			continue
		}
		var req request
		if err := json.Unmarshal(line, &req); err != nil {
			writeJSON(out, map[string]any{"ok": false, "error": "bad_json: " + err.Error()})
			continue
		}

		switch req.Op {
		case "isSafePath":
			writeJSON(out, map[string]any{"ok": true, "result": ws.IsSafePath(req.Target)})
		case "readFileSafe":
			writeJSON(out, map[string]any{"ok": true, "result": ws.ReadFileSafe(req.Target)})
		case "readFileRange":
			writeJSON(out, map[string]any{"ok": true, "result": ws.ReadFileRange(req.Target, req.Offset, req.Limit)})
		case "listDirSafe":
			writeJSON(out, map[string]any{"ok": true, "result": ws.ListDirSafe(req.Target)})
		case "loadAgentMd":
			content, found := ws.LoadAgentMd()
			writeJSON(out, map[string]any{"ok": true, "result": content, "found": found})
		case "diff":
			writeJSON(out, map[string]any{"ok": true, "result": diffutil.ShowDiff(req.OldContent, req.NewContent)})
		case "scanInjection":
			writeJSON(out, map[string]any{"ok": true, "result": shieldutil.ScanForInjection(req.Text)})
		case "sanitizeUntrusted":
			writeJSON(out, map[string]any{"ok": true, "result": shieldutil.SanitizeUntrusted(req.Text)})
		case "wrapUntrusted":
			writeJSON(out, map[string]any{"ok": true, "result": shieldutil.WrapUntrusted(req.Text, req.Source, req.Origin)})
		case "levenshtein":
			writeJSON(out, map[string]any{"ok": true, "result": safetyutil.LevenshteinDistance(req.A, req.B)})
		case "findNearest":
			writeJSON(out, map[string]any{"ok": true, "result": safetyutil.FindNearest(req.Name, req.Candidates)})
		case "buildIndex":
			writeJSON(out, map[string]any{"ok": true, "result": indexutil.BuildIndex(req.Files)})
		case "collectFiles":
			writeJSON(out, map[string]any{"ok": true, "result": indexutil.CollectFiles(req.Root, req.Exts)})
		case "findSymbol":
			writeJSON(out, map[string]any{"ok": true, "result": indexutil.FindSymbolQuery(req.Files, req.Query)})
		case "compactHistory":
			writeJSON(out, map[string]any{"ok": true, "result": compactionutil.CompactHistory(
				req.History, req.KeepRecent, req.MaxContent, req.MaxTotal)})
		default:
			writeJSON(out, map[string]any{"ok": false, "error": "unknown_op: " + req.Op})
		}
	}
}

func writeJSON(w *bufio.Writer, v any) {
	b, err := json.Marshal(v)
	if err != nil {
		fmt.Fprintln(w, `{"ok":false,"error":"marshal_failed"}`)
		w.Flush()
		return
	}
	w.Write(b)
	w.WriteByte('\n')
	w.Flush()
}
