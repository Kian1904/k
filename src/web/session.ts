// src/web/session.ts — M93: sesi web (jembatan chat browser ↔ pipeline KIAN).
//
// Satu WebSession = satu thread percakapan. Pipeline-nya SAMA dengan REPL:
//   classifyIntent → casual: runCasual | task: runInstruction (orchestrator → runTask).
// Bedanya cuma I/O: print/printBlock lewat event sink (SSE ke browser),
// approval & ask_user lewat POST /api/approve & /api/answer.
//
// Written by K'

import { classifyIntent } from '../intent.js';
import { runCasual } from '../run-casual.js';
import { runInstruction, getActiveAgent, setActiveAgent, listAgents } from '../orchestrator.ts';
import { discoverTools } from '../../mcp/client.js';
import { loadAgentMd } from '../utils/fs.js';
import { createThread, logStep, getRecentConversation } from '../db.ts';
import { createSessionStats } from '../core/repl-session.ts';
import { isDangerous } from '../approval.ts';
import { askWithFallback, getModelPrimary, setModelPrimary, PROVIDER_NAMES } from '../providers.ts';
import { loadProviders } from '../providers-registry.ts';
import { MODES, normalizeMode, DESTRUCTIVE_ACTIONS, decide, MODE_DESCRIPTIONS } from '../modes.js';
import { readEnv } from '../env.js';
import { getWorkspaceRoot } from '../core/workspace.ts';
import { listTools } from '../core/tool-registry.ts';

export type WebEmit = (event: string, data: Record<string, unknown>) => void;

interface PendingApproval {
  action: string;
  resolve: (v: { approved: boolean; condition: string | null }) => void;
  timer: any;
}

interface PendingAnswer {
  resolve: (s: string) => void;
  timer: any;
}

const APPROVAL_TIMEOUT_MS = 10 * 60 * 1000;
const ANSWER_TIMEOUT_MS = 15 * 60 * 1000;

export class WebSession {
  emit: WebEmit | null = null;
  threadId: number | bigint = createThread();
  stats = createSessionStats();
  approvalMode: string = normalizeMode(readEnv('MODE') || '') || MODES.SAFE;
  sessionAllowed = new Set<string>();
  pendingApprovals = new Map<string, PendingApproval>();
  pendingAnswers = new Map<string, PendingAnswer>();
  availableTools: any[] = [];
  agentMd: string | null = null;
  busy = false;
  private initialized = false;

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    try { this.availableTools = await discoverTools(); } catch { this.availableTools = []; }
    try { this.agentMd = loadAgentMd(); } catch { this.agentMd = null; }
  }

  private send(event: string, data: Record<string, unknown>): void {
    try { this.emit?.(event, data); } catch { /* client putus → jangan matiin sesi */ }
  }

  modelLabel(): string {
    const key = getModelPrimary();
    const provider = key ? (PROVIDER_NAMES.find((p: any) => p.key === key)?.label || key) : '(belum ada provider)';
    let modelId: string | null = null;
    try { modelId = loadProviders().find((p: any) => p.name === key)?.model ?? null; } catch { /* ignore */ }
    return modelId ? `${provider} · ${modelId}` : provider;
  }

  state(): Record<string, unknown> {
    const agent = getActiveAgent();
    return {
      model: this.modelLabel(),
      provider: getModelPrimary() || '',
      mode: this.approvalMode,
      cwd: getWorkspaceRoot(),
      tools: listTools().length,
      agent: (agent as any)?.name || 'generic',
      busy: this.busy,
      threadId: Number(this.threadId),
    };
  }

  /** M94: daftar provider/model buat dropdown di UI. */
  listModels(): Array<{ name: string; label: string; model: string; active: boolean }> {
    try {
      const current = getModelPrimary();
      return loadProviders()
        .filter((p: any) => p && p.name && p.active !== false)
        .map((p: any) => ({
          name: p.name,
          label: PROVIDER_NAMES.find((x: any) => x.key === p.name)?.label || p.name,
          model: p.model || '',
          active: p.name === current,
        }));
    } catch { return []; }
  }

  async setModel(name: string): Promise<{ ok: boolean; error?: string }> {
    const target = String(name ?? '').trim();
    const found = loadProviders().find((p: any) => p.name === target);
    if (!found) return { ok: false, error: `provider "${target}" ga ada` };
    setModelPrimary(target);
    try {
      const { writeRoutingConfig } = await import('../config-store.ts');
      writeRoutingConfig({ primary: target });
    } catch { /* runtime only */ }
    this.send('state', this.state());
    return { ok: true };
  }

  /** M94: daftar agent buat dropdown (generic + role). */
  listAgentsOption(): Array<{ name: string; label: string }> {
    const out: Array<{ name: string; label: string }> = [{ name: 'generic', label: 'generic' }];
    try {
      for (const a of listAgents() as any[]) out.push({ name: a.name, label: a.label || a.name });
    } catch { /* ignore */ }
    return out;
  }

  setAgent(name: string): { ok: boolean; error?: string } {
    const target = String(name ?? '').trim() || 'generic';
    try {
      setActiveAgent(target === 'generic' ? null : target);
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
    this.send('state', this.state());
    return { ok: true };
  }

  setMode(mode: string): string | null {
    const m = normalizeMode(mode);
    if (!m) return null;
    this.approvalMode = m;
    this.send('state', this.state());
    return m;
  }

  resolveApproval(id: string, decision: string, condition?: string): boolean {
    const p = this.pendingApprovals.get(id);
    if (!p) return false;
    clearTimeout(p.timer);
    this.pendingApprovals.delete(id);
    if (decision === 'once') p.resolve({ approved: true, condition: null });
    else if (decision === 'session') {
      this.sessionAllowed.add(p.action);
      p.resolve({ approved: true, condition: null });
    } else if (decision === 'condition') {
      p.resolve({ approved: true, condition: String(condition || '').trim() || null });
    } else p.resolve({ approved: false, condition: null });
    return true;
  }

  resolveAnswer(id: string, answer: string): boolean {
    const p = this.pendingAnswers.get(id);
    if (!p) return false;
    clearTimeout(p.timer);
    this.pendingAnswers.delete(id);
    p.resolve(String(answer ?? ''));
    return true;
  }

  private askApproval = async (label: string, { forceAsk = false }: { forceAsk?: boolean } = {}): Promise<{ approved: boolean; condition: string | null }> => {
    const destructive = forceAsk || DESTRUCTIVE_ACTIONS.has(String(label).toLowerCase());
    const verdict = decide(this.approvalMode, { action: label, isDestructive: destructive });
    if (verdict.auto) {
      this.send('log', { kind: 'auto', text: `${label} auto-approved (mode: ${this.approvalMode.toUpperCase()}).` });
      return { approved: true, condition: null };
    }
    if (!forceAsk && this.sessionAllowed.has(label)) {
      this.send('log', { kind: 'auto', text: `${label} diizinkan untuk sesi ini.` });
      return { approved: true, condition: null };
    }
    const id = `ap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    return await new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.pendingApprovals.has(id)) {
          this.pendingApprovals.delete(id);
          resolve({ approved: false, condition: null });
        }
      }, APPROVAL_TIMEOUT_MS);
      timer.unref?.();
      this.pendingApprovals.set(id, { action: label, resolve, timer });
      this.send('approval', { id, action: label, destructive, allowSession: !forceAsk });
    });
  };

  private askUser = async (question: string, options?: string[]): Promise<string> => {
    const id = `uq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    return await new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.pendingAnswers.has(id)) {
          this.pendingAnswers.delete(id);
          resolve('');
        }
      }, ANSWER_TIMEOUT_MS);
      timer.unref?.();
      this.pendingAnswers.set(id, { resolve, timer });
      this.send('ask_user', { id, question: String(question || ''), options: options || [] });
    });
  };

  /** Proses satu pesan user → stream event lewat this.emit. */
  async handleMessage(text: string): Promise<void> {
    const msg = String(text ?? '').trim();
    if (!msg) return;
    if (this.busy) { this.send('error', { text: 'Sesi masih sibuk — tunggu tugas sebelumnya selesai.' }); return; }
    await this.init();
    this.busy = true;
    try {
      // ── command ringan ────────────────────────────────────────────────────
      if (msg === '/clear' || msg === '/reset') {
        this.threadId = createThread();
        this.send('assistant', { text: `Thread baru #${this.threadId} dibuat.`, final: true });
        this.send('state', this.state());
        return;
      }
      if (msg.startsWith('/mode')) {
        const arg = msg.split(/\s+/).slice(1).join(' ').trim();
        if (!arg) {
          this.send('assistant', { text: `Mode approval sekarang: ${this.approvalMode}\n${MODE_DESCRIPTIONS[this.approvalMode] || ''}`, final: true });
        } else {
          const m = this.setMode(arg);
          this.send('assistant', { text: m ? `Mode approval → ${m}` : `Mode invalid: "${arg}" (safe | wellwell | yolo)`, final: true });
        }
        return;
      }
      if (msg === '/help') {
        this.send('assistant', { text: 'Ketik pesan biasa buat task/obrolan. Command: /clear (thread baru), /mode [safe|wellwell|yolo], /help.', final: true });
        return;
      }

      logStep({ threadId: Number(this.threadId), role: 'user', content: msg } as any);
      const intent = await classifyIntent(msg, askWithFallback);

      if (intent === 'casual') {
        const reply = await runCasual(msg, getRecentConversation(Number(this.threadId), 10), this.stats.stats, this.stats.trackProvider, this.stats.trackAction);
        logStep({ threadId: Number(this.threadId), role: 'assistant', content: String(reply) } as any);
        this.send('assistant', { text: String(reply ?? ''), final: true });
        return;
      }

      this.send('busy', { value: true });
      try {
        const result = await runInstruction(
          msg,
          this.agentMd,
          this.availableTools,
          Number(this.threadId),
          this.stats.stats as any,
          (p: string | null) => this.stats.trackProvider(p || 'unknown'),
          this.stats.trackAction,
          isDangerous,
          this.askApproval as any,
          this.askUser as any,
        );
        if (typeof result === 'string' && result.trim()) {
          this.send('turn_end', { result: result.trim() });
        }
      } finally {
        this.send('busy', { value: false });
      }
    } catch (err: any) {
      this.send('error', { text: err?.message || String(err) });
    } finally {
      this.busy = false;
    }
  }
}
