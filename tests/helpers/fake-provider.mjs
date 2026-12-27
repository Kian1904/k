// tests/helpers/fake-provider.mjs
//
// Server OpenAI-compatible lokal buat test headless end-to-end. Tujuannya satu:
// jalur SUKSES (`ACTION: done`) harus bisa dieksekusi tanpa API key asli dan
// tanpa internet. Tanpa ini, klaim "exit 0 cuma kalau journal completed" cuma
// teori — persis celah yang ditembak reviewer.
//
// Server balas format step agent K apa adanya, lalu test bisa ganti perilakunya
// lewat `behavior` (done / never / error).
import http from 'node:http';

/**
 * @param {{ behavior?: 'done'|'never'|'error'|'script', script?: string[] }} [opts]
 */
export function startFakeProvider(opts = {}) {
  let behavior = opts.behavior || 'done';
  let script = opts.script || [];
  let calls = 0;

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      calls++;

      if (behavior === 'error') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'fake provider down' } }));
        return;
      }

      let content;
      if (behavior === 'slow') {
        // Tiap langkah nyata & unik (jadi bukan loop buntu) dan tidak butuh
        // approval (headless menolak bash), tapi lambat — dipakai buat memicu
        // timeout beneran, bukan guard anti-loop.
        content = [
          'REASONING: membaca berkas berikutnya secara perlahan.',
          'ACTION: read',
          `TARGET: package.json`,
          `OFFSET: ${calls}`,
        ].join('\n');
      } else if (behavior === 'script') {
        // Tiap panggilan ambil satu langkah; habis -> ulang langkah terakhir.
        const step = script[Math.min(calls - 1, script.length - 1)] || 'ACTION: chat\nSAY: menunggu';
        content = step;
      } else if (behavior === 'done') {
        content = [
          'REASONING: pekerjaan sudah selesai dan buktinya ada di hasil aksi.',
          'ACTION: done',
          'SUMMARY: semua langkah selesai, tidak ada yang tersisa.',
        ].join('\n');
      } else {
        // 'never': model terus ngaku kerja tapi tidak pernah selesai.
        content = [
          'REASONING: masih mengerjakan bagian berikutnya.',
          'ACTION: glob',
          'PATTERN: **/*.nonexistent',
        ].join('\n');
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{ message: { role: 'assistant', content } }],
      }));
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}/v1`,
        get calls() { return calls; },
        setBehavior(next) { behavior = next; },
        setScript(next) { script = next; behavior = 'script'; },
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}
