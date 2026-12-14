// Test oracle untuk compactionutil — hasil Go harus IDENTIK dengan JS.
//
// Oracle utamanya tetap tests/test-go-compaction.mjs (JS vs Go lewat bridge).
// File ini mengunci perilaku unit-level supaya regresi ketangkep tanpa Node.
package compactionutil

import (
	"strings"
	"testing"
)

func TestSummarizeEntry_KosongTidakPanik(t *testing.T) {
	// Entry kosong = semua field absen. Versi JS juga tidak boleh crash.
	got := SummarizeEntry(Entry{}, 0)
	if !strings.HasPrefix(got, "Langkah 1: ") {
		t.Errorf("prefix salah: %q", got)
	}
}

func TestSummarizeEntry_ReadSebutJumlahChar(t *testing.T) {
	got := SummarizeEntry(Entry{"action": "read", "target": "a.js", "content": strings.Repeat("x", 500)}, 0)
	if !strings.Contains(got, "READ a.js") {
		t.Errorf("target hilang: %q", got)
	}
	if !strings.Contains(got, "500 char") {
		t.Errorf("ukuran hilang: %q", got)
	}
}

func TestSummarizeEntry_ListDirMinimalSatuEntri(t *testing.T) {
	// JS: ''.split('\n').length === 1 — bukan 0.
	got := SummarizeEntry(Entry{"action": "list_dir", "target": ".", "listing": ""}, 0)
	if !strings.Contains(got, "(1 entri)") {
		t.Errorf("harus 1 entri untuk listing kosong: %q", got)
	}
	got2 := SummarizeEntry(Entry{"action": "list_dir", "target": ".", "listing": "a\nb\nc"}, 0)
	if !strings.Contains(got2, "(3 entri)") {
		t.Errorf("harus 3 entri: %q", got2)
	}
}

func TestSummarizeEntry_EditApproved(t *testing.T) {
	diterapkan := SummarizeEntry(Entry{"action": "edit", "target": "b.js", "approved": true}, 0)
	if !strings.Contains(diterapkan, "diterapkan") {
		t.Errorf("approved=true harus 'diterapkan': %q", diterapkan)
	}
	ditolak := SummarizeEntry(Entry{"action": "edit", "target": "b.js", "approved": false}, 0)
	if !strings.Contains(ditolak, "DITOLAK") {
		t.Errorf("approved=false harus 'DITOLAK': %q", ditolak)
	}
	// Field absen juga berarti DITOLAK (JS truthiness).
	absen := SummarizeEntry(Entry{"action": "edit", "target": "b.js"}, 0)
	if !strings.Contains(absen, "DITOLAK") {
		t.Errorf("approved absen harus 'DITOLAK': %q", absen)
	}
}

func TestSummarizeEntry_MoveSertakanDest(t *testing.T) {
	got := SummarizeEntry(Entry{"action": "move", "target": "a.js", "dest": "b.js", "approved": true}, 0)
	if !strings.Contains(got, "a.js → b.js") {
		t.Errorf("dest hilang: %q", got)
	}
}

func TestSummarizeEntry_UserConditionTidakDiringkasHabis(t *testing.T) {
	// Teks user_condition harus sampai ke model (hint [RECOVERY: ...]).
	long := "[RECOVERY: " + strings.Repeat("x", 400) + "]"
	got := SummarizeEntry(Entry{"action": "user_condition", "condition": long}, 0)
	if !strings.Contains(got, "RECOVERY") {
		t.Errorf("hint recovery hilang: %q", got)
	}
	// Dipotong di 300 rune, bukan dibuang.
	if len([]rune(got)) > 400 {
		t.Errorf("terlalu panjang: %d", len([]rune(got)))
	}
}

func TestTruncateContent_PendekTidakDiubah(t *testing.T) {
	if got := TruncateContent("abc", 100); got != "abc" {
		t.Errorf("harus utuh: %q", got)
	}
}

func TestTruncateContent_SimpanAwalDanAkhir(t *testing.T) {
	long := strings.Repeat("A", 1000) + strings.Repeat("B", 1000)
	got := TruncateContent(long, 200)
	if !strings.Contains(got, "DIPOTONG") {
		t.Errorf("penanda hilang: %q", got)
	}
	if !strings.HasPrefix(got, "A") || !strings.HasSuffix(got, "B") {
		t.Errorf("awal/akhir tidak disimpan")
	}
	if got2 := TruncateContent(long, 200); len([]rune(got2)) > 300 {
		t.Errorf("hasil terlalu panjang: %d", len([]rune(got2)))
	}
}

func TestCompactHistory_Kosong(t *testing.T) {
	r := CompactHistory(nil, 0, 0, 0)
	if r.Text != "(belum ada langkah)" || r.Compacted {
		t.Errorf("kosong salah: %+v", r)
	}
}

func TestCompactHistory_SedikitTidakDiringkas(t *testing.T) {
	few := []Entry{
		{"action": "read", "target": "a.js", "content": "isi a"},
		{"action": "edit", "target": "a.js", "approved": true},
	}
	r := CompactHistory(few, 8, 0, 0)
	if r.Compacted {
		t.Errorf("tidak seharusnya compacted")
	}
	if !strings.Contains(r.Text, "isi a") {
		t.Errorf("isi file hilang: %q", r.Text)
	}
}

func TestCompactHistory_BanyakLangkah(t *testing.T) {
	many := make([]Entry, 50)
	for i := range many {
		many[i] = Entry{"action": "read", "target": "file" + itoa(i) + ".js", "content": strings.Repeat("X", 3000)}
	}
	r := CompactHistory(many, 8, 0, 0)
	if !r.Compacted {
		t.Errorf("harus compacted")
	}
	if r.Summarized != 42 {
		t.Errorf("summarized harus 42, dapat %d", r.Summarized)
	}
	if !strings.Contains(r.Text, "[RINGKASAN 42 LANGKAH AWAL]") {
		t.Errorf("header ringkasan hilang")
	}
	if !strings.Contains(r.Text, "[AKHIR RINGKASAN]") {
		t.Errorf("penutup ringkasan hilang")
	}
	if !strings.Contains(r.Text, "Langkah 50: READ file49.js") {
		t.Errorf("langkah terakhir harus detail penuh")
	}
}

func TestCompactHistory_HormatiMaxTotal(t *testing.T) {
	huge := make([]Entry, 500)
	for i := range huge {
		huge[i] = Entry{"action": "read", "target": "f" + itoa(i) + ".js", "content": strings.Repeat("Y", 5000)}
	}
	r := CompactHistory(huge, 8, 0, 10000)
	if len([]rune(r.Text)) > 12000 {
		t.Errorf("melebihi batas: %d rune", len([]rune(r.Text)))
	}
	if !strings.Contains(r.Text, "dipotong") {
		t.Errorf("harus menyebut langkah dipotong")
	}
}

func TestEstimateTokens_Kasar(t *testing.T) {
	if got := EstimateTokens(strings.Repeat("a", 400)); got != 100 {
		t.Errorf("harus 100, dapat %d", got)
	}
	if got := EstimateTokens(""); got != 0 {
		t.Errorf("kosong harus 0, dapat %d", got)
	}
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var b []byte
	for n > 0 {
		b = append([]byte{byte('0' + n%10)}, b...)
		n /= 10
	}
	return string(b)
}
