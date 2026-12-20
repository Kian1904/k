// src/web/server.ts — M93: `kian web` local HTTP server (browser UI).
//
// Routes:
//   GET  /                → ui.html (SPA, self-contained, no CDN)
//   GET  /api/state       → JSON state sesi (model, mode, agent, cwd, tools)
//   POST /api/chat        → {message} → SSE stream (event: log|approval|ask_user|busy|state|error|turn_end|end)
//   POST /api/approve     → {id, decision: once|session|deny|condition, condition?}
//   POST /api/answer      → {id, answer}
//   POST /api/mode        → {mode: safe|wellwell|yolo}
//
// Bind 127.0.0.1 default (server ini bisa eksekusi shell — jangan expose publik).
//
// Written by K'

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSession } from './session.ts';
import { setEventSink } from '../ui.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const WEB_UI_PATH = path.join(__dirname, 'ui.html');

const MAX_BODY = 1024 * 1024;

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('body terlalu besar')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, obj: unknown): void {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

export interface WebServerOptions {
  port?: number;
  host?: string;
  session?: WebSession;
}

export interface WebServerHandle {
  server: http.Server;
  port: number;
  host: string;
  url: string;
  session: WebSession;
  close: () => Promise<void>;
}

export async function startWebServer(opts: WebServerOptions = {}): Promise<WebServerHandle> {
  const port = Number.isFinite(opts.port) ? Number(opts.port) : Number(process.env.KIAN_WEB_PORT || 3080);
  const host = opts.host || process.env.KIAN_WEB_HOST || '127.0.0.1';
  const session = opts.session || new WebSession();
  await session.init();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    try {
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        const html = fs.readFileSync(WEB_UI_PATH, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(html);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/state') {
        sendJson(res, 200, session.state());
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/mode') {
        const body = JSON.parse((await readBody(req)) || '{}');
        const m = session.setMode(String(body.mode || ''));
        sendJson(res, m ? 200 : 400, { ok: !!m, mode: m || session.approvalMode });
        return;
      }

      // M94 — dropdown model & agent di UI.
      if (req.method === 'GET' && url.pathname === '/api/models') {
        sendJson(res, 200, { models: session.listModels() });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/model') {
        const body = JSON.parse((await readBody(req)) || '{}');
        const r = await session.setModel(String(body.name || ''));
        sendJson(res, r.ok ? 200 : 400, r.ok ? { ok: true, state: session.state() } : { ok: false, error: r.error });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/agents') {
        sendJson(res, 200, { agents: session.listAgentsOption() });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/agent') {
        const body = JSON.parse((await readBody(req)) || '{}');
        const r = session.setAgent(String(body.name || 'generic'));
        sendJson(res, r.ok ? 200 : 400, r.ok ? { ok: true, state: session.state() } : { ok: false, error: r.error });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/approve') {
        const body = JSON.parse((await readBody(req)) || '{}');
        const ok = session.resolveApproval(String(body.id || ''), String(body.decision || 'deny'), body.condition);
        sendJson(res, 200, { ok });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/answer') {
        const body = JSON.parse((await readBody(req)) || '{}');
        const ok = session.resolveAnswer(String(body.id || ''), String(body.answer ?? ''));
        sendJson(res, 200, { ok });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/chat') {
        if (session.busy) { sendJson(res, 409, { error: 'busy' }); return; }
        const body = JSON.parse((await readBody(req)) || '{}');
        const message = String(body.message ?? '').trim();
        if (!message) { sendJson(res, 400, { error: 'message kosong' }); return; }

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.flushHeaders?.();
        const send = (event: string, data: unknown) => {
          if (res.writableEnded || res.destroyed) return;
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        };
        session.emit = (ev, data) => send(ev, data);
        // M93: print/printBlock/actionIndicator → SSE 'log' (kind asli kebawa).
        setEventSink((kind: string, text: string) => send('log', { kind, text }));
        send('state', session.state());
        try {
          await session.handleMessage(message);
        } catch (err: any) {
          send('error', { text: err?.message || String(err) });
        }
        send('end', {});
        setEventSink(null);
        session.emit = null;
        res.end();
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
    } catch (err: any) {
      try { sendJson(res, 500, { error: err?.message || String(err) }); } catch { /* ignore */ }
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  return {
    server,
    port: actualPort,
    host,
    url: `http://${host}:${actualPort}`,
    session,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
