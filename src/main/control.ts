import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WebContents } from 'electron';
import type { ControlResponse } from '../shared/types';

/**
 * Control server for agents in PRSM's terminals: the `prsm` command and its MCP server (cli.ts) send
 * HTTP requests to it, the window carries them out (renderer/src/control.ts).
 *
 * It listens on a named pipe (Windows) or a Unix socket in a folder only the user can open, never on a
 * TCP port: web pages in a browser cannot reach it. Every request also needs the token. Both reach the
 * terminals as environment variables (PRSM_IPC, PRSM_TOKEN), together with PRSM_TERMINAL, the ID of
 * the terminal, so that PRSM knows which project and which terminal is asking.
 *
 * Request: POST /v1/<method> with JSON parameters; answer: ControlResponse as JSON.
 */
export class ControlServer {
  readonly token = randomBytes(24).toString('hex');
  private address = '';
  private socketDir = '';
  private server: Server | null = null;
  private readonly pending = new Map<number, { resolve: (r: ControlResponse) => void; timer: NodeJS.Timeout }>();
  private seq = 0;

  constructor(private readonly getTarget: () => WebContents | null) {}

  start(): void {
    if (process.platform === 'win32') {
      this.address = `\\\\.\\pipe\\prsm-${process.pid}-${randomBytes(6).toString('hex')}`;
    } else {
      // mkdtemp creates the folder with mode 0700: on Linux /tmp is open to everyone
      this.socketDir = mkdtempSync(join(tmpdir(), 'prsm-'));
      this.address = join(this.socketDir, 'control.sock');
    }
    this.server = createServer((req, res) => void this.handle(req, res));
    this.server.on('error', (e) => console.error('PRSM control server:', e.message));
    this.server.listen(this.address);
  }

  /** Environment variables for a new terminal */
  env(): Record<string, string> {
    return this.address ? { PRSM_IPC: this.address, PRSM_TOKEN: this.token } : {};
  }

  stop(): void {
    this.server?.close();
    this.server = null;
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, error: 'PRSM is closing.' });
      this.pending.delete(id);
    }
    if (this.socketDir) rmSync(this.socketDir, { recursive: true, force: true });
  }

  /** Answer of the window to a forwarded request */
  answer(id: number, response: ControlResponse): void {
    const p = this.pending.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(id);
    p.resolve(response);
  }

  private authorized(req: IncomingMessage): boolean {
    const given = Buffer.from(String(req.headers.authorization ?? ''));
    const wanted = Buffer.from(`Bearer ${this.token}`);
    return given.length === wanted.length && timingSafeEqual(given, wanted);
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (status: number, body: ControlResponse): void => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (!this.authorized(req)) return send(401, { ok: false, error: 'Wrong or missing token.' });
    const method = /^\/v1\/([\w.]+)$/.exec(req.url ?? '')?.[1];
    if (req.method !== 'POST' || !method) return send(404, { ok: false, error: 'Unknown request.' });
    let params: Record<string, unknown>;
    try {
      params = JSON.parse(await readBody(req)) as Record<string, unknown>;
      if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error();
    } catch {
      return send(400, { ok: false, error: 'The request is not a JSON object.' });
    }
    send(200, await this.forward(method, params));
  }

  private forward(method: string, params: Record<string, unknown>): Promise<ControlResponse> {
    const target = this.getTarget();
    if (!target || target.isLoading()) return Promise.resolve({ ok: false, error: 'The PRSM window is not ready.' });
    // waiting requests bring their own time limit (seconds); the window answers before it runs out
    const waitSeconds = typeof params.timeout === 'number' && params.timeout > 0 ? Math.min(params.timeout, 3600) : 0;
    const limit = (waitSeconds + 30) * 1000;
    const id = ++this.seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.answer(id, { ok: false, error: 'The PRSM window did not answer.' }), limit);
      this.pending.set(id, { resolve, timer });
      target.send('control:request', id, method, params);
    });
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > 4 * 1024 * 1024) {
        reject(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Folder of PRSM's own commands for the terminals (prsm, prsm.cmd) */
export const binDir = (appPath: string): string => join(appPath, 'resources', 'bin');

/** The built command line (src/main/cli.ts) */
export const cliPath = (appPath: string): string => join(appPath, 'out', 'main', 'cli.js');

/** Skill that explains the agents how to use PRSM */
export const skillDir = (appPath: string): string => join(appPath, 'resources', 'agent', 'skills', 'prsm');
