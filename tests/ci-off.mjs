// tests/ci-off.mjs — preload untuk runner non-CI.
//
// DIAMOND: package `is-in-ci` (dipakai ink) ngecek env pada saat MODUL DI-IMPORT.
// Kalau env punya CI (kayak GitHub Actions), isInCi = true → ink cuma nulis frame
// terakhir dan ga handle erase-escape → capture output kosong → test renderer
// gagal di CI padahal kodenya sehat.
//
// File ini di-preload SEBELUM apa pun, jadi process.env.CI diubah ke 'false'
// (is-in-ci: env.CI !== 'false' → false). Dipakai via:
//   node --import ./tests/ci-off.mjs --import tsx tests/test-x.mjs
//
// Written by K'

if (process.env.CI !== 'false') {
  process.env.CI = 'false';
}
