import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import * as nodePty from 'node-pty';
import type { WebContents } from 'electron';
import type { PtyCreateOptions } from '../shared/types';

/**
 * Wird beim Start jeder PowerShell ausgeführt. Der Prompt meldet über unsichtbare
 * OSC-Sequenzen (Nummer 7777) an die App:
 *   cmd    – der zuletzt ausgeführte Befehl + ob er erfolgreich war
 *   prompt – der aktuelle Ordner
 *   input  – hier beginnt die Eingabezeile
 * Der eigene Prompt des Nutzers (z. B. aus $PROFILE) bleibt erhalten.
 */
const SHELL_INTEGRATION = String.raw`
$global:__ckLastId = -1
$global:__ckFirst = $true
function global:__ckOsc([string]$kind, [string]$text) {
  "$([char]27)]7777;$kind;" + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($text)) + [char]7
}
if (Test-Path Function:\prompt) { $global:__ckOrigPrompt = $function:prompt }
function global:prompt {
  $ok = $?
  $code = $global:LASTEXITCODE
  $s = ''
  $h = Get-History -Count 1
  if ($global:__ckFirst) {
    $global:__ckFirst = $false
    if ($h) { $global:__ckLastId = $h.Id }
  } elseif ($h -and $h.Id -ne $global:__ckLastId) {
    $global:__ckLastId = $h.Id
    $s += __ckOsc 'cmd' ((@{ cmd = $h.CommandLine; ok = $ok }) | ConvertTo-Json -Compress)
  }
  $s += __ckOsc 'prompt' $PWD.ProviderPath
  $p = if ($global:__ckOrigPrompt) { & $global:__ckOrigPrompt } else { "PS $($PWD.Path)> " }
  $global:LASTEXITCODE = $code
  $s + ($p -join '') + (__ckOsc 'input' '')
}
`;

let shellCache: string | null = null;

function findShell(): string {
  if (shellCache) return shellCache;
  try {
    const out = execFileSync('where.exe', ['pwsh.exe'], { encoding: 'utf8', windowsHide: true });
    const first = out.split(/\r?\n/).find((l) => l.trim());
    if (first && existsSync(first.trim())) {
      shellCache = first.trim();
      return shellCache;
    }
  } catch {
    // kein PowerShell 7 installiert
  }
  shellCache = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return shellCache;
}

const encodedIntegration = Buffer.from(SHELL_INTEGRATION, 'utf16le').toString('base64');

export class PtyManager {
  private readonly terms = new Map<string, nodePty.IPty>();
  private readonly buffers = new Map<string, string>();
  private flushTimer: NodeJS.Timeout | null = null;

  constructor(private readonly getTarget: () => WebContents | null) {}

  create(opts: PtyCreateOptions): void {
    if (this.terms.has(opts.id)) return;
    const cwd = existsSync(opts.cwd) ? opts.cwd : (process.env.USERPROFILE ?? 'C:\\');
    const env = { ...process.env, COCKPIT: '1', TERM_PROGRAM: 'cockpit' } as Record<string, string>;
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.ELECTRON_RENDERER_URL;
    const term = nodePty.spawn(findShell(), ['-NoLogo', '-NoExit', '-EncodedCommand', encodedIntegration], {
      name: 'xterm-256color',
      cols: Math.max(2, opts.cols),
      rows: Math.max(2, opts.rows),
      cwd,
      env,
      useConpty: true,
    });
    this.terms.set(opts.id, term);
    term.onData((data) => this.queue(opts.id, data));
    term.onExit(({ exitCode }) => {
      this.flush();
      this.terms.delete(opts.id);
      this.getTarget()?.send('pty:exit', opts.id, exitCode);
    });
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
