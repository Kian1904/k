// Package compactionutil — port dari src/context-compaction.js.
//
// Kompres history task biar context gak meledak. Ini operasi STRING-BOUND:
// puluhan/ratusan langkah, tiap langkah bisa berisi isi file penuh (KB), dan
// hasilnya direkonstruksi berulang. Di JS, `text.length` dihitung ulang tiap
// potong dan `parts.join` menyalin seluruh string. CPU-bound + alokasi berat
// di heap — kandidat yang layak untuk Go.
//
// Catatan port: semua pembatas (separator, header, format) HARUS sama persis
// dengan versi JS. tests/test-context-compaction.mjs + test-go-compaction.mjs
// adalah oracle: hasil harus IDENTIK, bukan sekadar mirip.
package compactionutil

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

// Default parameter — HARUS sama dengan konstanta versi JS.
const (
	DefaultKeepRecent = 8
	DefaultMaxContent = 2000
	DefaultMaxTotal   = 24000
)

// CompactResult — hasil compactHistory.
//
// CATATAN PROTOKOL (penting): `Text` TIDAK cukup untuk komunikasi lewat bridge.
// JS `.slice()` bisa memotong tepat di tengah surrogate pair, menghasilkan lone
// surrogate (mis. 0xD83D). Go `encoding/json` MENOLAK mengirim lone surrogate —
// byte WTF-8 selalu jadi U+FFFD, jadi `Text` akan beda dari JS.
//
// Karena itu hasil di sini menyertakan `TextUnits`: hasil teks sebagai deret
// UTF-16 code unit. Sisi JS merakit ulang pakai String.fromCharCode supaya byte
// identik dengan versi JS. `Text` tetap dikirim buat pemakai native Go/CLI, dan
// sebagai fallback kalau clause `textUnits` tidak ada.
//
// Yang bersih: string valid apa pun (tanpa lone surrogate) menghasilkan
// TextUnits yang sama persis dengan Text.
type CompactResult struct {
	Text           string   `json:"text"`
	TextUnits      []uint16 `json:"textUnits"`
	Compacted      bool     `json:"compacted"`
	OriginalLength int      `json:"originalLength"`
	FinalLength    int      `json:"finalLength"`
	Summarized     int      `json:"summarized"`
}

// withUnits — lengkapi CompactResult dengan TextUnits.
func withUnits(r CompactResult) CompactResult {
	r.TextUnits = utf16Units(r.Text)
	return r
}

// Entry — satu langkah history. Field-nya sengaja longgar (map) supaya cocok
// dengan bentuk history yang heterogen di JS: tiap action punya field berbeda
// (content, listing, command, query, url, tool, agent, condition, text, dest).
type Entry map[string]any

// S — ambil field string dengan default kosong (JS `h?.x ?? ''`).
// HANYA dipakai untuk field yang di JS memang punya fallback (`|| ''` / `?? ''`).
// Field yang di JS diinterpolasi mentah (mis. `h.target` pada case read) TIDAK
// boleh lewat sini — JS mencetak literal "undefined", dan oracle menuntutnya.
func (e Entry) S(key string) string {
	if v, ok := e[key]; ok {
		if s, ok := v.(string); ok {
			return s
		}
	}
	return ""
}

// Raw — nilai field apa adanya, ditiru seperti JS menginterpolasi `${h.x}`:
// absen / null → "undefined" / "null" (JS String() coercion), string apa adanya,
// angka/bool diformat seperti JS.
func (e Entry) Raw(key string) string {
	v, ok := e[key]
	if !ok {
		return "undefined"
	}
	switch t := v.(type) {
	case nil:
		return "null"
	case string:
		return t
	case bool:
		if t {
			return "true"
		}
		return "false"
	case float64:
		// JSON number → JS number → String(). Format integer tanpa .0.
		if t == float64(int64(t)) {
			return strconv.FormatInt(int64(t), 10)
		}
		return strconv.FormatFloat(t, 'g', -1, 64)
	default:
		// Objek/array: JS memberi "[object Object]" / "a,b". Tidak dipakai di
		// field yang relevan, tapi jangan panik.
		if b, err := json.Marshal(v); err == nil {
			return string(b)
		}
		return "undefined"
	}
}

// B — ambil field boolean (JS truthiness untuk `approved`).
func (e Entry) B(key string) bool {
	if v, ok := e[key]; ok {
		if b, ok := v.(bool); ok {
			return b
		}
	}
	return false
}

// Action — nama action (string kosong kalau tidak ada).
func (e Entry) Action() string { return e.S("action") }

// Slice — potong string secara aman (JS slice membolehkan index lewat batas).
//
// PENTING: JS string index dan .length berbasis UTF-16 CODE UNIT, bukan rune.
// supaya oracle JS-vs-Go benar-benar identik, Go harus mengukur unit yang sama.
func Slice(s string, start, end int) string {
	units := utf16Units(s)
	n := len(units)
	if start < 0 {
		start = 0
	}
	if end > n {
		end = n
	}
	if start >= end {
		return ""
	}
	return decodeJS(units[start:end])
}

// decodeJS — konversi deret UTF-16 code unit ke string dengan perilaku JS.
//
// Beda krusial dari utf16.Decode: JS MENGIZINKAN lone surrogate (mis. hasil
// `'😀'.slice(0, 1)` yang menyisakan 0xD83D saja) dan menyimpannya apa adanya.
// utf16.Decode menggantinya jadi U+FFFD. Oracle JS-vs-Go menuntut perilaku JS:
// surrogate pair utuh → digabung, lone surrogate → dipertahankan lewat encoding
// WTF-8 (rune invalid dipetakan kembali ke byte aslinya).
func decodeJS(units []uint16) string {
	var b strings.Builder
	for i := 0; i < len(units); i++ {
		u := units[i]
		if u >= 0xD800 && u <= 0xDBFF && i+1 < len(units) {
			lo := units[i+1]
			if lo >= 0xDC00 && lo <= 0xDFFF {
				r := rune(u-0xD800)<<10 | rune(lo-0xDC00) + 0x10000
				b.WriteRune(r)
				i++
				continue
			}
		}
		if u >= 0xD800 && u <= 0xDFFF {
			// Lone surrogate: tulis ulang sebagai 3 byte UTF-8 (WTF-8), sama
			// seperti Node menyimpannya di string. Bukan U+FFFD.
			b.WriteByte(byte(0xE0 | (u >> 12)))
			b.WriteByte(byte(0x80 | ((u >> 6) & 0x3F)))
			b.WriteByte(byte(0x80 | (u & 0x3F)))
			continue
		}
		b.WriteRune(rune(u))
	}
	return b.String()
}

// utf16Units — representasi string sebagai deret UTF-16 code unit (seperti
// yang dilihat JS). Tiap rune astral (di luar BMP) jadi dua unit (surrogate
// pair); rune BMP jadi satu unit.
//
// Byte invalid (WTF-8 dari lone surrogate yang kita tulis sendiri di decodeJS)
// dipetakan kembali ke unit surrogate-nya, bukan U+FFFD — supaya string round-trip
// (Slice → utf16Units → Slice) stabil seperti JS.
func utf16Units(s string) []uint16 {
	out := make([]uint16, 0, len(s))
	b := []byte(s)
	for i := 0; i < len(b); {
		c := b[i]
		switch {
		case c < 0x80:
			out = append(out, uint16(c))
			i++
		case c >= 0xC2 && c <= 0xDF && i+1 < len(b) && b[i+1]&0xC0 == 0x80:
			out = append(out, uint16(c&0x1F)<<6|uint16(b[i+1]&0x3F))
			i += 2
		case c >= 0xE0 && c <= 0xEF && i+2 < len(b) && b[i+1]&0xC0 == 0x80 && b[i+2]&0xC0 == 0x80:
			u := uint16(c&0x0F)<<12 | uint16(b[i+1]&0x3F)<<6 | uint16(b[i+2]&0x3F)
			out = append(out, u)
			i += 3
		case c >= 0xF0 && c <= 0xF4 && i+3 < len(b) && b[i+1]&0xC0 == 0x80 && b[i+2]&0xC0 == 0x80 && b[i+3]&0xC0 == 0x80:
			r := rune(c&0x07)<<18 | rune(b[i+1]&0x3F)<<12 | rune(b[i+2]&0x3F)<<6 | rune(b[i+3]&0x3F)
			r -= 0x10000
			out = append(out, uint16(0xD800+(r>>10)), uint16(0xDC00+(r&0x3FF)))
			i += 4
		default:
			// Byte rusak: JS akan melihatnya sebagai U+FFFD juga.
			out = append(out, 0xFFFD)
			i++
		}
	}
	return out
}

// LenUTF16 — panjang string dalam code unit (setara JS `s.length`).
func LenUTF16(s string) int { return len(utf16Units(s)) }

// First — ambil maksimal n code unit pertama.
func First(s string, n int) string {
	return Slice(s, 0, n)
}

// approvedText — JS pakai ternary `h.approved ? 'diterapkan' : 'DITOLAK'`.
func approvedText(e Entry) string {
	if e.B("approved") {
		return "diterapkan"
	}
	return "DITOLAK"
}

// SummarizeEntry — ringkas satu entry history jadi 1 baris.
// idx 0-based (versi JS memakai idx+1 sebagai nomor langkah).
//
// PENTING soal "mentah vs fallback": di versi JS, sebagian field diinterpolasi
// mentah (`${h.target}`) dan sebagian pakai fallback (`(h.content || '')`).
// Field mentah yang absen akan mencetak literal "undefined" — itu perilaku JS
// yang WAJAR di sini, dan oracle menuntut Go mereplikasinya. Tiap pemakaian
// di bawah ini sudah dipetakan satu-satu dari sumber JS, jangan diubah rata.
func SummarizeEntry(e Entry, idx int) string {
	n := idx + 1
	switch e.Action() {
	case "read":
		// JS: `${h.target}` mentah, `(h.content || '')` fallback.
		return fmt.Sprintf("Langkah %d: READ %s (%d char)", n, e.Raw("target"), lenJS(e.S("content")))
	case "list_dir":
		// JS: `${h.target}` mentah, `(h.listing || '')` fallback.
		return fmt.Sprintf("Langkah %d: LIST_DIR %s (%d entri)", n, e.Raw("target"), countLines(e.S("listing")))
	case "chat":
		return fmt.Sprintf("Langkah %d: CHAT", n)
	case "edit", "write", "append", "mkdir":
		// JS: `${h.target}` mentah.
		return fmt.Sprintf("Langkah %d: %s %s — %s", n, strings.ToUpper(e.Action()), e.Raw("target"), approvedText(e))
	case "delete", "rename", "move":
		// JS: `${h.target}` mentah; dest dicek dulu (`h.dest ? ' → ' + h.dest : ''`).
		dest := ""
		if e.S("dest") != "" {
			dest = " → " + e.S("dest")
		}
		return fmt.Sprintf("Langkah %d: %s %s%s — %s", n, strings.ToUpper(e.Action()), e.Raw("target"), dest, approvedText(e))
	case "bash":
		errText := "ok"
		if e.S("error") != "" {
			errText = "ERROR"
		}
		// JS: `(h.command || '').slice(0, 60)`.
		return fmt.Sprintf("Langkah %d: BASH `%s` — %s", n, First(e.S("command"), 60), errText)
	case "web_search":
		return fmt.Sprintf("Langkah %d: WEB_SEARCH \"%s\"", n, First(e.S("query"), 50))
	case "web_fetch":
		// JS: `${h.url}` mentah.
		return fmt.Sprintf("Langkah %d: WEB_FETCH %s", n, e.Raw("url"))
	case "mcp_call":
		// JS: `${h.tool}` mentah.
		return fmt.Sprintf("Langkah %d: MCP_CALL %s", n, e.Raw("tool"))
	case "delegate":
		// JS: `${h.agent}` mentah.
		return fmt.Sprintf("Langkah %d: DELEGATE %s", n, e.Raw("agent"))
	case "user_condition":
		// PENTING: teks user_condition sering berisi hint recovery ([RECOVERY: ...])
		// yang HARUS sampai ke model. Jangan diringkas jadi 1 baris — simpan teksnya.
		return fmt.Sprintf("Langkah %d: USER_CONDITION — %s", n, First(e.S("condition"), 300))
	case "note":
		t := e.S("text")
		if t == "" {
			t = e.S("note")
		}
		return fmt.Sprintf("Langkah %d: NOTE — %s", n, First(t, 200))
	default:
		// JS: `Langkah ${n}: ${(h.action || 'unknown').toUpperCase()} ${h.target || ''}`.trim()
		// — action absen jadi 'UNKNOWN', target absen jadi '', lalu di-trim.
		action := e.Action()
		if action == "" {
			action = "unknown"
		}
		return strings.TrimSpace(fmt.Sprintf("Langkah %d: %s %s", n, strings.ToUpper(action), e.S("target")))
	}
}

// lenJS — setara JS `(x || '').length` dalam code unit.
func lenJS(s string) int { return LenUTF16(s) }

// countLines — JS `(h.listing || '').split('\n').length`.
// String kosong → [''] → 1, jadi SELALU minimal 1. Ini penting buat oracle.
func countLines(s string) int {
	return strings.Count(s, "\n") + 1
}

// TruncateContent — potong isi file panjang, sisakan awal (60%) + akhir (40%).
func TruncateContent(content string, max int) string {
	if max <= 0 {
		max = DefaultMaxContent
	}
	n := LenUTF16(content)
	if n <= max {
		return content
	}
	head := max * 6 / 10
	tail := max - head
	return fmt.Sprintf("%s\n\n[...DIPOTONG %d karakter...]\n\n%s",
		Slice(content, 0, head), n-max, Slice(content, n-tail, n))
}

// summarizeOrDefault — cabang "recent" non-khusus memakai summarizeEntry.
func summarizeOrDefault(e Entry, n int) string {
	// versi JS memanggil summarizeEntry(h, n - 1) supaya nomor langkah = n.
	return SummarizeEntry(e, n-1)
}

// CompactHistory — kompak history jadi teks hemat token.
//
// keepRecent/maxContent/maxTotal: 0 = pakai default (JS pakai default parameter).
func CompactHistory(history []Entry, keepRecent, maxContent, maxTotal int) CompactResult {
	if keepRecent <= 0 {
		keepRecent = DefaultKeepRecent
	}
	if maxContent <= 0 {
		maxContent = DefaultMaxContent
	}
	if maxTotal <= 0 {
		maxTotal = DefaultMaxTotal
	}

	if len(history) == 0 {
		return withUnits(CompactResult{
			Text:           "(belum ada langkah)",
			Compacted:      false,
			OriginalLength: 0,
			FinalLength:    0,
			Summarized:     0,
		})
	}

	cut := len(history) - keepRecent
	if cut < 0 {
		cut = 0
	}
	old := history[:cut]
	recent := history[cut:]

	parts := []string{}

	if len(old) > 0 {
		parts = append(parts, fmt.Sprintf("[RINGKASAN %d LANGKAH AWAL]", len(old)))
		for i := 0; i < len(old); i++ {
			parts = append(parts, SummarizeEntry(old[i], i))
		}
		parts = append(parts, "[AKHIR RINGKASAN]")
	}

	for i := 0; i < len(recent); i++ {
		h := recent[i]
		n := cut + i + 1
		if h.Action() == "read" {
			// JS bagian "recent": `${h.target}` mentah; isi file lewat truncateContent.
			parts = append(parts, fmt.Sprintf("Langkah %d: READ %s\n--- ISI FILE ---\n%s\n--- END ---",
				n, h.Raw("target"), TruncateContent(h.S("content"), maxContent)))
		} else if h.Action() == "list_dir" {
			// JS: `${h.target}` mentah, `${h.listing}` mentah.
			parts = append(parts, fmt.Sprintf("Langkah %d: LIST_DIR %s\n%s", n, h.Raw("target"), h.Raw("listing")))
		} else if h.Action() == "chat" {
			parts = append(parts, fmt.Sprintf("Langkah %d: CHAT — \"%s\"", n, First(h.S("reply"), 80)))
		} else {
			parts = append(parts, summarizeOrDefault(h, n))
		}
	}

	text := strings.Join(parts, "\n")
	originalLength := LenUTF16(text)

	// Kalau masih kelewat batas total, potong bagian ringkasan lama.
	if LenUTF16(text) > maxTotal && len(old) > 0 {
		recentText := strings.Join(parts[len(old)+2:], "\n")
		budget := maxTotal - LenUTF16(recentText) - 100
		if budget > 0 {
			summaryLines := parts[1 : len(old)+1]
			kept := []string{}
			used := 0
			for _, line := range summaryLines {
				if used+LenUTF16(line) > budget {
					break
				}
				kept = append(kept, line)
				used += LenUTF16(line)
			}
			dropped := len(summaryLines) - len(kept)
			header := fmt.Sprintf("[RINGKASAN %d LANGKAH AWAL", len(old))
			if dropped > 0 {
				header += fmt.Sprintf(" — %d langkah awal dipotong", dropped)
			}
			header += "]"
			rebuilt := []string{header}
			rebuilt = append(rebuilt, kept...)
			rebuilt = append(rebuilt, "[AKHIR RINGKASAN]")
			rebuilt = append(rebuilt, recentText)
			text = strings.Join(rebuilt, "\n")
		}
	}

	// Kalau MASIH kelewat, potong isi file di langkah recent sampai masuk batas.
	if LenUTF16(text) > maxTotal {
		perStep := (maxTotal - 500) / max(1, len(recent))
		if perStep < 200 {
			perStep = 200
		}
		rebuilt := []string{}
		if len(old) > 0 {
			summaryLines := make([]string, len(old))
			for i := range old {
				summaryLines[i] = SummarizeEntry(old[i], i)
			}
			recentEstimate := 0
			for _, h := range recent {
				if h.Action() == "read" {
					recentEstimate += perStep + 60
				} else {
					recentEstimate += 60
				}
			}
			summaryBudget := maxTotal - recentEstimate - 200
			if summaryBudget < 0 {
				summaryBudget = 0
			}
			kept := []string{}
			used := 0
			for _, line := range summaryLines {
				if used+LenUTF16(line) > summaryBudget {
					break
				}
				kept = append(kept, line)
				used += LenUTF16(line)
			}
			dropped := len(summaryLines) - len(kept)
			header := fmt.Sprintf("[RINGKASAN %d LANGKAH AWAL", len(old))
			if dropped > 0 {
				header += fmt.Sprintf(" — %d langkah awal dipotong", dropped)
			}
			header += "]"
			rebuilt = append(rebuilt, header)
			rebuilt = append(rebuilt, kept...)
			rebuilt = append(rebuilt, "[AKHIR RINGKASAN]")
		}
		for i := 0; i < len(recent); i++ {
			h := recent[i]
			n := cut + i + 1
			if h.Action() == "read" {
				rebuilt = append(rebuilt, fmt.Sprintf("Langkah %d: READ %s\n--- ISI FILE ---\n%s\n--- END ---",
					n, h.Raw("target"), TruncateContent(h.S("content"), perStep)))
			} else if h.Action() == "list_dir" {
				rebuilt = append(rebuilt, fmt.Sprintf("Langkah %d: LIST_DIR %s\n%s",
					n, h.Raw("target"), First(h.Raw("listing"), perStep)))
			} else {
				rebuilt = append(rebuilt, summarizeOrDefault(h, n))
			}
		}
		text = strings.Join(rebuilt, "\n")
	}

	return withUnits(CompactResult{
		Text:           text,
		Compacted:      len(old) > 0,
		OriginalLength: originalLength,
		FinalLength:    LenUTF16(text),
		Summarized:     len(old),
	})
}

// EstimateTokens — estimasi token kasar (char/4), setara Math.ceil(s.length/4).
func EstimateTokens(text string) int {
	n := LenUTF16(text)
	if n == 0 {
		return 0
	}
	return (n + 3) / 4
}
