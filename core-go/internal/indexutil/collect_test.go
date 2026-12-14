// Test tambahan untuk CollectFiles + FindSymbolQuery (dipakai bridge).
package indexutil

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestCollectFiles_SkipDirsDanExts(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, filepath.Join(dir, "a.js"), "export function alpha() {}")
	writeFile(t, filepath.Join(dir, "b.ts"), "export class Beta {}")
	writeFile(t, filepath.Join(dir, "c.txt"), "bukan kode")
	writeFile(t, filepath.Join(dir, "node_modules", "luar.js"), "export function luar() {}")
	writeFile(t, filepath.Join(dir, "sub", "d.mjs"), "export const gamma = () => {}")

	got := CollectFiles(dir, nil)
	if len(got) != 3 {
		t.Fatalf("harus 3 file, dapat %d: %v", len(got), got)
	}
	for _, f := range got {
		if strings.Contains(f, "node_modules") {
			t.Errorf("node_modules tidak boleh masuk: %s", f)
		}
		if strings.HasSuffix(f, ".txt") {
			t.Errorf(".txt tidak boleh masuk: %s", f)
		}
	}
}

func TestCollectFiles_ExtsCustom(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, filepath.Join(dir, "a.js"), "x")
	writeFile(t, filepath.Join(dir, "b.py"), "x")

	got := CollectFiles(dir, []string{".py"})
	if len(got) != 1 || !strings.HasSuffix(got[0], "b.py") {
		t.Fatalf("filter exts gagal: %v", got)
	}
}

func TestCollectFiles_RootTidakAdaTidakPanik(t *testing.T) {
	if got := CollectFiles(filepath.Join(t.TempDir(), "tidak-ada"), nil); len(got) != 0 {
		t.Errorf("harus kosong: %v", got)
	}
}

func TestFindSymbolQuery_BacaFileLaluCari(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, filepath.Join(dir, "a.js"), "export function buildIndex() {}\nexport class Scanner {}\n")
	writeFile(t, filepath.Join(dir, "b.js"), "export function findSymbol() {}\n")

	files := CollectFiles(dir, nil)
	got := FindSymbolQuery(files, "build")
	if len(got) != 1 || got[0].Name != "buildIndex" {
		t.Fatalf("cari 'build' gagal: %+v", got)
	}
	// case-insensitive
	got2 := FindSymbolQuery(files, "SCANNER")
	if len(got2) != 1 || got2[0].Name != "Scanner" {
		t.Fatalf("cari 'SCANNER' harus case-insensitive: %+v", got2)
	}
	if got3 := FindSymbolQuery(files, "tidakada"); len(got3) != 0 {
		t.Errorf("harus kosong: %+v", got3)
	}
}
