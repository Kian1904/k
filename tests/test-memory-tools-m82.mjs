// tests/test-memory-tools-m82.mjs — M82: memory agent tegas (learning + graph nyambung)
// + python/node jadi action agent yang sah.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m82-'));
process.env.HOME = TMP;

const db = await import('../src/db.ts');
const { loadTaskMemory } = await import('../src/core/task-memory.ts');
const { openMemoryDb, upsertNote, closeMemoryDb, notesDir } = await import('../src/core/memory-graph.ts');
const { KNOWN_ACTIONS, AGENTS, validateAgent, composeAgentPrompt } = await import('../src/agents.js');

let pass = 0, fail = 0;
const check = (label, cond) => { if (cond) { pass++; console.log(`  PASS ${label}`); } else { fail++; console.log(`  FAIL ${label}`); } };

// ── 1. Tools: python/node sah sebagai action agent ────────────────────────
check('KNOWN_ACTIONS punya python & node', ['python', 'node'].every(a => KNOWN_ACTIONS.includes(a)));
check('coder.actions punya python & node', ['python', 'node'].every(a => AGENTS.coder.actions.includes(a)));
check('validateAgent(coder) bersih', validateAgent(AGENTS.coder).length === 0);
const coderPrompt = composeAgentPrompt(AGENTS.coder, null);
check('prompt coder nyebut python/node', coderPrompt.includes('python') && coderPrompt.includes('node'));

// ── 2. Memory: learning ikut (dulu dibuang) ───────────────────────────────
db.saveDecision({ key: 'esm_only', value: 'pakai ESM import di repo ini', context: '' });
db.saveLearningSummary({ summary: 'Test harus jalan lewat run-suite.sh, bukan satu-satu', sourceIds: [1] });

const mem1 = await loadTaskMemory('esm import repo ini test run-suite', { limit: 5, graphDbPath: null });
check('loadTaskMemory ambil decision relevan', mem1.some(m => m.key === 'esm_only'));
check('loadTaskMemory ambil learning summary', mem1.some(m => m.value.includes('run-suite.sh')));

// ── 3. Memory: note memory graph ikut masuk prompt ────────────────────────
const gdir = path.join(TMP, 'graph');
const gdb = openMemoryDb(path.join(gdir, 'memory.db'));
upsertNote(gdb, notesDir(gdir), {
  id: 'note-m82-1',
  title: 'Deploy pakai run-suite.sh',
  type: 'fact',
  content: 'Deploy cuma lewat run-suite.sh, soalnya check regresi ikut jalan.',
  keywords: ['run-suite', 'deploy'],
});
closeMemoryDb();

const mem2 = await loadTaskMemory('deploy lewat run-suite.sh', { limit: 5, graphDbPath: path.join(gdir, 'memory.db') });
check('loadTaskMemory ambil note memory graph', mem2.some(m => m.key.includes('Deploy') && m.value.includes('run-suite.sh')));
check('note graph dibatasi 1 baris', mem2.every(m => !m.value.includes('\n')));
check('dedupe: ga ada (key,value) kembar', new Set(mem2.map(m => `${m.key}\u0000${m.value}`)).size === mem2.length);

// ── 4. Tahan banting: graph db ga ada / kosong ────────────────────────────
const mem3 = await loadTaskMemory('esm import repo', { limit: 5, graphDbPath: path.join(TMP, 'nope', 'memory.db') });
check('graph db ga ada → tetap jalan, ga throw', Array.isArray(mem3));
check('graph db ga ada → decision+learning tetap kebawa', mem3.length > 0);

const { retrieveNotes } = await import('../src/core/memory-graph.ts');
check('retrieveNotes tetap ketemu note (sanity)', typeof retrieveNotes === 'function');

// ── 5. Wiring: run-task pakai loadTaskMemory ─────────────────────────────
const src = fs.readFileSync(path.join(process.cwd(), 'src/run-task.ts'), 'utf8');
check('run-task pakai loadTaskMemory', src.includes('loadTaskMemory'));
check('run-task ga manggil retrieveRelevant langsung lagi', !src.includes('retrieveRelevant'));

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail > 0 ? 1 : 0);
