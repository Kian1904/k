// M114: penjadwal job minimal — satu loop, satu keputusan per menit.
//
// Kenapa parser cron sendiri, bukan library:
// repo ini zero-dep (lihat package.json: cuma chalk, dotenv, ink, react, tsx).
// Menambah dependency cuma buat satu job pagi itu harga yang tidak sepadan.
// Yang dibutuhkan cuma subset: menit, jam, tanggal, bulan, hari — dan `*`,
// angka, rentang, dan daftar. Tanpa `L`, `W`, `#`, atau nama bulan.
//
// Prinsip yang dipegang:
// - Keputusan "jalan atau tidak" dihitung dari WAKTU, bukan dari timer yang
//   dianggap tepat. `setInterval` bisa telat 30 detik karena laptop tidur;
//   kalau keputusannya "sudah lewat jam 7?", job tetap jalan sekali.
// - Satu job, satu run per slot. Kalau slot-nya kelewat 3 jam (mesin mati),
//   JANGAN kejar ketinggalan — itu bikin 3 run berturut-turut yang semuanya
//   gagal karena alasan yang sama. Lewat = lewat, dicatat.
// - Tidak ada retry di sini. Retry butuh data: berapa kali gagal karena apa.
//   Itu sesudah 2-3 pagi nyata, bukan sebelumnya.
//
// Written by K' + theo (agent)

import {
  listJobs,
  getAttempts,
  reconcileStaleAttempts,
  heartbeatAttempt,
  heartbeatOwnedAttempts,
  type JobRow,
} from '../db.ts';
import { runJobOnce, type RunJobResult } from './jobs.ts';

/** Bidang cron yang didukung, dalam urutan: menit jam tanggal bulan hari. */
export interface CronFields {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  /** true kalau tanggal DAN hari dua-duanya dibatasi (aturan OR ala cron). */
  domRestricted: boolean;
  dowRestricted: boolean;
}

const RANGES: ReadonlyArray<[number, number]> = [
  [0, 59], // menit
  [0, 23], // jam
  [1, 31], // tanggal
  [1, 12], // bulan
  [0, 6],  // hari (0 = Minggu)
];

function parseField(raw: string, index: number): Set<number> {
  const [min, max] = RANGES[index];
  const out = new Set<number>();
  for (const part of raw.split(',')) {
    const piece = part.trim();
    if (!piece) throw new Error(`field cron kosong: "${raw}"`);

    // "*/n" dan "a-b/n" → langkah
    const [rangePart, stepPart] = piece.split('/');
    const step = stepPart === undefined ? 1 : Number(stepPart);
    if (!Number.isInteger(step) || step <= 0) {
      throw new Error(`langkah cron tidak valid: "${piece}"`);
    }

    let start: number;
    let end: number;
    if (rangePart === '*') {
      start = min;
      end = max;
    } else if (rangePart.includes('-')) {
      const [a, b] = rangePart.split('-').map(Number);
      if (!Number.isInteger(a) || !Number.isInteger(b)) {
        throw new Error(`rentang cron tidak valid: "${piece}"`);
      }
      start = a;
      end = b;
    } else {
      const n = Number(rangePart);
      if (!Number.isInteger(n)) throw new Error(`angka cron tidak valid: "${piece}"`);
      start = n;
      // "5/10" artinya dari 5 sampai maks, langkah 10 (perilaku cron standar).
      end = stepPart === undefined ? n : max;
    }

    if (start < min || end > max || start > end) {
      throw new Error(`cron di luar jangkauan (${min}-${max}): "${piece}"`);
    }
    for (let v = start; v <= end; v += step) out.add(v);
  }
  return out;
}

/**
 * Parse ekspresi cron 5 bidang. Melempar error dengan pesan jelas kalau salah —
 * jadwal yang salah harus ketahuan saat didaftarkan, bukan diam-diam tidak
 * pernah jalan.
 */
export function parseCron(expr: string): CronFields {
  const parts = String(expr || '').trim().split(/\s+/);
  if (parts.length !== 5) {
    throw new Error(`cron butuh 5 bidang (menit jam tanggal bulan hari), dapat ${parts.length}: "${expr}"`);
  }
  const fields: CronFields = {
    minutes: parseField(parts[0], 0),
    hours: parseField(parts[1], 1),
    daysOfMonth: parseField(parts[2], 2),
    months: parseField(parts[3], 3),
    daysOfWeek: parseField(parts[4], 4),
    domRestricted: parts[2] !== '*',
    dowRestricted: parts[4] !== '*',
  };
  return fields;
}

/**
 * Apakah jadwal cocok dengan menit tertentu.
 *
 * Aturan tanggal-vs-hari mengikuti cron POSIX: kalau dua-duanya dibatasi,
 * cocok berarti SALAH SATU cocok (OR), bukan dua-duanya. Ini yang bikin
 * "0 7 1 * 1" jalan tiap tanggal 1 DAN tiap Senin, bukan cuma kalau kebetulan
 * tanggal 1 jatuh Senin. Banyak implementasi buatan sendiri salah di sini.
 */
export function matchesCron(fields: CronFields, at: Date): boolean {
  if (!fields.minutes.has(at.getMinutes())) return false;
  if (!fields.hours.has(at.getHours())) return false;
  if (!fields.months.has(at.getMonth() + 1)) return false;

  const domHit = fields.daysOfMonth.has(at.getDate());
  const dowHit = fields.daysOfWeek.has(at.getDay());

  if (fields.domRestricted && fields.dowRestricted) return domHit || dowHit;
  if (fields.domRestricted) return domHit;
  if (fields.dowRestricted) return dowHit;
  return true;
}

/** Kunci slot: satu job hanya boleh jalan sekali per menit yang cocok. */
export function slotKey(jobId: string, at: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  // Jam LOKAL mesin, karena cron juga dibaca sebagai jam lokal. Jangan pakai
  // getUTC* di sini: kalau box UTC, slot 07:00 lokal tersimpan sebagai 07:00
  // UTC dan cocok dengan jadwal yang berbeda 7 jam.
  return `${jobId}@${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}T${p(at.getHours())}:${p(at.getMinutes())}`;
}

export interface SchedulerOptions {
  /** Interval pemeriksaan. Default 20 detik — cukup rapat untuk menit, murah. */
  tickMs?: number;
  /** Dipakai test supaya waktu bisa dikendalikan. */
  now?: () => Date;
  /** Batas umur slot: lebih dari ini, run tidak dikejar. Default 3 jam. */
  maxCatchUpMs?: number;
  /** Pemanggil yang mau mencatat/mengirim notifikasi. */
  onRun?: (result: RunJobResult) => void;
  /** Pemanggil yang mau tahu saat job dilewati. */
  onSkip?: (info: { job: JobRow; slot: string; reason: string }) => void;
  /** Dipanggil dengan attempt yang ditutup saat reconcile start. */
  onReconcile?: (closed: Array<{ jobId: string; attemptNo: number }>) => void;
  /** Interval detak kepemilikan attempt. Default 15 detik (sepertiga TTL reconcile). */
  heartbeatMs?: number;
  /** Override waktu untuk heartbeat — dipakai test. */
  nowMs?: () => number;
}

export interface SchedulerHandle {
  stop: () => void;
  /** Jalankan satu putaran pemeriksaan (dipakai test & `kian daemon --once`). */
  tick: () => Promise<void>;
  /** Segarkan heartbeat attempt milik proses ini sekarang juga. */
  heartbeat: () => number;
}

const DEFAULT_TICK_MS = 20_000;
const DEFAULT_HEARTBEAT_MS = 15_000;
const DEFAULT_MAX_CATCH_UP_MS = 3 * 60 * 60 * 1000;

/**
 * Mulai loop penjadwal. Tidak ada state di disk selain tabel `job_attempts` —
 * "sudah jalan di slot ini" dibaca dari attempt terakhir, bukan dari file
 * penanda. Satu sumber kebenaran, jadi restart tidak bisa bikin job dobel.
 */
export function startScheduler(options: SchedulerOptions = {}): SchedulerHandle {
  const tickMs = options.tickMs ?? DEFAULT_TICK_MS;
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const now = options.now ?? (() => new Date());
  const maxCatchUpMs = options.maxCatchUpMs ?? DEFAULT_MAX_CATCH_UP_MS;

  let timer: ReturnType<typeof setInterval> | null = null;
  let beatTimer: ReturnType<typeof setInterval> | null = null;
  let running = false;

  // Detak kepemilikan. Dijalankan SEBELUM reconcile di bawah, dan tidak
  // bergantung pada tick: attempt yang jalan 15 menit harus tetap terlihat
  // hidup walau tick-nya sedang sibuk menunggu job selesai.
  const heartbeat = (): number => {
    try {
      return heartbeatOwnedAttempts();
    } catch {
      return 0;
    }
  };

  // Reconcile SEKARANG, sebelum tick pertama: attempt 'running' yang tidak punya
  // proses harus ditutup jujur. Kalau tidak, laporan berbohong "masih jalan".
  // Sejak M-lalu: reconcile tidak lagi menutup attempt yang PID-nya masih hidup
  // — lihat reconcileStaleAttempts di db.ts.
  try {
    const closed = reconcileStaleAttempts();
    if (closed.length) {
      options.onReconcile?.(closed.map(a => ({ jobId: a.job_id, attemptNo: a.attempt_no })));
    }
  } catch {
    // Reconcile gagal bukan alasan scheduler tidak jalan.
  }

  const tick = async (): Promise<void> => {
    // Satu putaran pada satu waktu: kalau job sebelumnya masih jalan, jangan
    // buka attempt kedua untuk slot yang sama.
    if (running) return;
    running = true;
    try {
      const at = now();
      for (const job of listJobs()) {
        if (!job.enabled || !job.schedule) continue;

        let fields: CronFields;
        try {
          fields = parseCron(job.schedule);
        } catch (err) {
          options.onSkip?.({ job, slot: '-', reason: `jadwal tidak valid: ${(err as Error).message}` });
          continue;
        }
        if (!matchesCron(fields, at)) continue;

        const slot = slotKey(job.id, at);
        const last = getAttempts(job.id, 1)[0];

        // Sudah ada attempt untuk slot ini → jangan dobel. Cek kolom `slot`
        // (sumber kebenaran), bukan tebak dari timestamp: timestamp ditulis
        // SQLite dalam UTC sementara jadwal dibaca dalam jam lokal.
        const slotSuffix = slot.slice(slot.indexOf('@') + 1);
        if (last && last.slot === slotSuffix) continue;
        if (last && last.slot && last.slot === slotSuffix) continue;

        // Slot lama yang kelewat: jangan dikejar. Slot yang sudah lewat >3 jam
        // bukan "telat", itu "mesinnya mati" — menjalankannya sekarang cuma
        // menambah satu run yang hasilnya sudah tidak relevan.
        if (last?.finished_at) {
          const age = at.getTime() - new Date(last.finished_at).getTime();
          if (age > maxCatchUpMs) {
            options.onSkip?.({ job, slot, reason: `slot terlewat ${Math.round(age / 60000)} menit — tidak dikejar` });
            continue;
          }
        }

        try {
          // Klaim slot lewat DB (UNIQUE job_id+slot). Kalau proses lain sudah
          // mengklaim lebih dulu, INSERT ini gagal dan kita lewati — bukan
          // jalan dua kali.
          const result = await runJobOnce(job.id, { timeoutMs: 15 * 60 * 1000, slot: slotSuffix });
          options.onRun?.(result);
        } catch (err) {
          const msg = (err as Error).message;
          if (/UNIQUE|constraint/i.test(msg)) {
            options.onSkip?.({ job, slot, reason: 'slot sudah diklaim proses lain' });
          } else {
            options.onSkip?.({ job, slot, reason: `gagal menjalankan: ${msg}` });
          }
        }
      }
    } finally {
      running = false;
    }
  };

  timer = setInterval(() => { void tick(); }, tickMs);
  // Jangan tahan proses tetap hidup cuma karena penjadwal.
  (timer as unknown as { unref?: () => void }).unref?.();

  beatTimer = setInterval(heartbeat, heartbeatMs);
  (beatTimer as unknown as { unref?: () => void }).unref?.();

  return {
    stop: () => {
      if (timer) clearInterval(timer); timer = null;
      if (beatTimer) clearInterval(beatTimer); beatTimer = null;
    },
    tick,
    heartbeat,
  };
}

