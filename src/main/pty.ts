import { execFileSync } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as nodePty from 'node-pty';
import type { WebContents } from 'electron';
import type { PtyCreateOptions } from '../shared/types';
import { terminalEnv } from './shellEnv';

/**
 * Wird beim Start jeder PowerShell ausgeführt. Der Prompt meldet über unsichtbare
 * OSC-Sequenzen (Nummer 7777) an die App:
 *   cmd    – der zuletzt ausgeführte Befehl + ob er erfolgreich war
 *   prompt – der aktuelle Ordner
 *   input  – hier beginnt die Eingabezeile
 *   run    – diese Eingabezeile wird gleich ausgeführt (genauer als das, was auf dem
 *            Bildschirm steht: ein umgebrochener Prompt verschiebt sich beim Ändern der Größe)
 * Der eigene Prompt des Nutzers (z. B. aus $PROFILE) bleibt erhalten.
 *
 * Inhalt vom letzten Mal (PRSM_RESTORE_FILE) gibt die Shell selbst aus: Was die App
 * vorher ins Terminal schreibt, löscht ConPTY beim Start wieder.
 */
const SHELL_INTEGRATION = String.raw`
if ($env:PRSM_RESTORE_FILE) {
  $__ckRestore = $env:PRSM_RESTORE_FILE
  Remove-Item Env:\PRSM_RESTORE_FILE
  if (Test-Path -LiteralPath $__ckRestore) {
    Write-Host ([IO.File]::ReadAllText($__ckRestore)) -ForegroundColor DarkGray
    Remove-Item -LiteralPath $__ckRestore -Force -ErrorAction SilentlyContinue
  }
  Remove-Variable __ckRestore
}
$global:__ckLastId = -1
$global:__ckFirst = $true
function global:__ckOsc([string]$kind, [string]$text) {
  "$([char]27)]7777;$kind;" + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($text)) + [char]7
}
function global:__ckWrapReadLine {
  if ($global:__ckOrigReadLine -or -not (Test-Path Function:\PSConsoleHostReadLine)) { return }
  $global:__ckOrigReadLine = $function:PSConsoleHostReadLine
  function global:PSConsoleHostReadLine {
    $line = & $global:__ckOrigReadLine
    [Console]::Write((__ckOsc 'run' $line))
    $line
  }
}
if (Test-Path Function:\prompt) { $global:__ckOrigPrompt = $function:prompt }
function global:prompt {
  $ok = $?
  # PSReadLine ist spätestens beim ersten Prompt geladen
  __ckWrapReadLine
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
  /** Inhalt vom letzten Mal, bis die Shell ihn gelesen hat; Rest wird beim Beenden gelöscht */
  private readonly restoreFiles = new Map<string, string>();
  private flushTimer: NodeJS.Timeout | null = null;

  constructor(private readonly getTarget: () => WebContents | null) {}

  create(opts: PtyCreateOptions): void {
    if (this.terms.has(opts.id)) return;
    const cwd = existsSync(opts.cwd) ? opts.cwd : (process.env.USERPROFILE ?? 'C:\\');
    // ohne die Spuren von `npm start` (NODE_ENV, npm_*, PATH mit node_modules\.bin)
    const env: Record<string, string> = { ...terminalEnv(process.env), PRSM: '1', TERM_PROGRAM: 'prsm' };
    if (opts.restore) {
      const file = join(tmpdir(), `prsm-restore-${process.pid}-${opts.id.replace(/[^\w-]/g, '')}.txt`);
      try {
        writeFileSync(file, opts.restore, 'utf8');
        env.PRSM_RESTORE_FILE = file;
        this.restoreFiles.set(opts.id, file);
      } catch {
        // dann eben ohne den alten Inhalt
      }
    }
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
      this.removeRestoreFile(opts.id);
      this.getTarget()?.send('pty:exit', opts.id, exitCode);
    });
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
