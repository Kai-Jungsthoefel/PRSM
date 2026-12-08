import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import * as nodePty from 'node-pty';
import { app, type WebContents } from 'electron';
import type { PtyCreateOptions, PtyInfo } from '../shared/types';
import { terminalEnv } from './shellEnv';
import { shellLaunch } from './shells';

/** startup scripts of the shells (see shells.ts) */
const scriptDir = (): string => join(app.getAppPath(), 'resources', 'shell');

export class PtyManager {
  private readonly terms = new Map<string, nodePty.IPty>();
  private readonly buffers = new Map<string, string>();
  /** Inhalt vom letzten Mal, bis die Shell ihn gelesen hat; Rest wird beim Beenden gelöscht */
  private readonly restoreFiles = new Map<string, string>();
  private flushTimer: NodeJS.Timeout | null = null;

  /** extraEnv: variables for the agent connector (control.ts) plus the folder of PRSM's own commands for PATH */
  constructor(
    private readonly getTarget: () => WebContents | null,
    private readonly extraEnv: () => { env: Record<string, string>; binDir: string } = () => ({ env: {}, binDir: '' }),
  ) {}

  create(opts: PtyCreateOptions): PtyInfo | null {
    if (this.terms.has(opts.id)) return null;
    const cwd = existsSync(opts.cwd) ? opts.cwd : homedir();
    const shell = shellLaunch({ scriptDir: scriptDir() });
    // without the traces of `npm start` (NODE_ENV, npm_*, PATH with node_modules/.bin)
    const extra = this.extraEnv();
    const env: Record<string, string> = {
      ...terminalEnv(process.env, app.getSystemLocale()),
      ...shell.env,
      ...extra.env,
      PRSM: '1',
      PRSM_TERMINAL: opts.id,
      TERM_PROGRAM: 'prsm',
    };
    // `prsm` for agents: the folder with prsm and prsm.cmd goes first in PATH
    if (extra.binDir) {
      const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
      env[pathKey] = extra.binDir + (env[pathKey] ? delimiter + env[pathKey] : '');
    }
    if (opts.restore) {
      const file = join(tmpdir(), `prsm-restore-${process.pid}-${opts.id.replace(/[^\w-]/g, '')}.txt`);
      try {
        // readable by the user only (on Linux /tmp is open to everyone), and never through someone else's link
        rmSync(file, { force: true });
        writeFileSync(file, opts.restore, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
        env.PRSM_RESTORE_FILE = file;
        this.restoreFiles.set(opts.id, file);
      } catch {
        // dann eben ohne den alten Inhalt
      }
    }
    const term = nodePty.spawn(shell.file, shell.args, {
      name: 'xterm-256color',
      cols: Math.max(2, opts.cols),
      rows: Math.max(2, opts.rows),
      cwd,
      env,
      useConpty: process.platform === 'win32',
    });
    this.terms.set(opts.id, term);
    term.onData((data) => this.queue(opts.id, data));
    term.onExit(({ exitCode }) => {
      this.flush();
      this.terms.delete(opts.id);
      this.removeRestoreFile(opts.id);
      this.getTarget()?.send('pty:exit', opts.id, exitCode);
    });
    return { shell: shell.kind };
  }

  private removeRestoreFile(id: string): void {
    const file = this.restoreFiles.get(id);
    if (!file) return;
    this.restoreFiles.delete(id);
    rmSync(file, { force: true });
  }

  write(id: string, data: string): void {
    this.terms.get(id)?.write(data);
  }

  resize(id: string, cols: number, rows: number): void {
    const term = this.terms.get(id);
    if (!term || cols < 2 || rows < 2) return;
    try {
      term.resize(cols, rows);
    } catch {
      // Prozess ist gerade beendet worden
    }
  }

  kill(id: string): void {
    const term = this.terms.get(id);
    if (!term) return;
    this.terms.delete(id);
    this.removeRestoreFile(id);
    try {
      term.kill();
    } catch {
      // schon weg
    }
  }

  killAll(): void {
    for (const id of [...this.terms.keys()]) this.kill(id);
  }

  /** Ausgabe kurz sammeln, damit nicht jedes Byte einzeln über IPC geht. */
  private queue(id: string, data: string): void {
    this.buffers.set(id, (this.buffers.get(id) ?? '') + data);
    if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flush(), 5);
  }

  private flush(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    const target = this.getTarget();
    for (const [id, data] of this.buffers) target?.send('pty:data', id, data);
    this.buffers.clear();
  }
}
