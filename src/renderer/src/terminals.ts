import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal, type IMarker } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import type { ShellKind } from '../../shared/types';
import { api } from './api';
import { baseName, normalize } from './paths';
import { IS_MAC, IS_WINDOWS, isMod } from './platform';

export interface SessionInit {
  id: string;
  projectId: string;
  cwd: string;
  /** wird nach dem ersten Prompt eingetippt */
  command?: string;
  /** wird nach dem ersten Prompt eingetippt, aber nicht ausgeführt (was beim Schließen lief) */
  prefill?: string;
  /** Inhalt vom letzten Mal als Text; steht abgeblendet über dem ersten Prompt */
  restored?: { text: string; savedAt: number };
  title?: string;
}

/** Zeitpunkt für die Trennlinie unter wiederhergestelltem Inhalt, z. B. „02/12, 17:42“ */
function restoredLabel(savedAt: number): string {
  return new Date(savedAt).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

interface SessionHooks {
  changed(): void;
  /** The shell reports the command line of a command that starts now. */
  commandStarted(session: TerminalSession, command: string, cwd: string): void;
  /** `started`: commandStarted already reported this command. */
  commandFinished(session: TerminalSession, command: string, cwd: string, ok: boolean, started: boolean): void;
  closeRequested(session: TerminalSession): void;
  /** The program in the terminal wants the user: a bell, a notification (OSC 9/777), `prsm notify`, or an agent fell quiet. */
  attention(session: TerminalSession, message: string): void;
}

/** An agent that wrote for this long after the user's last key and then fell quiet for QUIET_MS is waiting. */
const WORK_MS = 3000;
const QUIET_MS = 4000;

const sessions = new Map<string, TerminalSession>();
let hooks: SessionHooks = { changed() {}, commandStarted() {}, commandFinished() {}, closeRequested() {}, attention() {} };

export function setSessionHooks(h: SessionHooks): void {
  hooks = h;
}

export function getSession(id: string): TerminalSession | undefined {
  return sessions.get(id);
}

api.onPtyData((id, data) => sessions.get(id)?.term.write(data));
api.onPtyExit((id, code) => sessions.get(id)?.handleExit(code));

/** Command that first changes into a folder (for “run in the active terminal”). */
export function commandIn(shell: ShellKind, dir: string, command: string): string {
  if (shell === 'pwsh') return `Set-Location -LiteralPath '${dir.replace(/'/g, "''")}'; ${command}`;
  return `cd -- '${dir.replace(/'/g, `'\\''`)}' && ${command}`;
}

const decoder = new TextDecoder();
function fromBase64(s: string): string {
  try {
    return decoder.decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
  } catch {
    return '';
  }
}

const THEME = {
  background: '#101216',
  foreground: '#d7dae0',
  cursor: '#e6e9ef',
  cursorAccent: '#101216',
  selectionBackground: '#3a4458',
  black: '#1d2026',
  red: '#f0716a',
  green: '#7fcf8b',
  yellow: '#e8c467',
  blue: '#6aa7ff',
  magenta: '#c398f5',
  cyan: '#5fd2db',
  white: '#d7dae0',
  brightBlack: '#5c6370',
  brightRed: '#ff8f88',
  brightGreen: '#9be3a5',
  brightYellow: '#f4d68a',
  brightBlue: '#8fbcff',
  brightMagenta: '#d6b4fa',
  brightCyan: '#86e3ea',
  brightWhite: '#ffffff',
};

export class TerminalSession {
  readonly id: string;
  readonly projectId: string;
  readonly term: Terminal;
  readonly el: HTMLDivElement;
  cwd: string;
  /** feste Beschriftung, z. B. Name eines gemerkten Befehls */
  customTitle: string | undefined;
  running = false;
  runningCommand = '';
  exited = false;
  /** the shell inside; known once it has started */
  shell: ShellKind = IS_WINDOWS ? 'pwsh' : 'bash';
  /** ID of the terminal whose agent opened this one (`prsm terminal open`); only such terminals take orders from agents */
  openedBy: string | undefined;
  /** what the program here wants from the user (an agent waits, a bell); until the user turns to the terminal */
  waiting: string | undefined;

  private readonly fitAddon = new FitAddon();
  private opened = false;
  private ptyStarted = false;
  private pending: string | undefined;
  private prefill: string | undefined;
  /** vorgetippter Befehl, solange im Terminal noch nichts anderes gestartet wurde */
  private unstartedPrefill: string | undefined;
  private restored: { text: string; savedAt: number } | undefined;
  private inputMarker: IMarker | undefined;
  private inputCol = 0;
  private resizeObserver: ResizeObserver | undefined;
  private killedByUser = false;
  private wantsFocus = false;
  /** command line the shell reported when the running command started; already in the history */
  private startedCommand: string | undefined;
  /** Ctrl+C was pressed while the command ran */
  private interrupted = false;
  /** line where the output of the running (or last) command starts; for agents waiting on it */
  private commandMarker: IMarker | undefined;
  private readonly outputListeners = new Set<() => void>();
  private lastInput = 0;
  private lastOutput = 0;
  /** start of the current stretch of output without a pause of QUIET_MS */
  private burstStart = 0;
  private quietTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(init: SessionInit) {
    this.id = init.id;
    this.projectId = init.projectId;
    this.cwd = init.cwd;
    this.pending = init.command;
    this.prefill = init.prefill;
    this.unstartedPrefill = init.prefill;
    this.restored = init.restored?.text ? init.restored : undefined;
    this.customTitle = init.title;
    this.el = document.createElement('div');
    this.el.className = 'xterm-host';
    this.term = new Terminal({
      fontFamily: "'Cascadia Mono', 'Cascadia Code', Consolas, ui-monospace, Menlo, 'DejaVu Sans Mono', 'Ubuntu Mono', 'Liberation Mono', 'Courier New', monospace",
      fontSize: 13.5,
      lineHeight: 1.15,
      cursorBlink: true,
      scrollback: 10000,
      allowProposedApi: true,
      // Windows only: xterm then compensates for how ConPTY wraps and redraws
      windowsPty: IS_WINDOWS ? { backend: 'conpty' } : undefined,
      // Links a program marks as such (OSC 8, e.g. Claude Code). Without a handler xterm asks “Do you want
      // to navigate …?” and then opens an empty window, which PRSM blocks. The text of such a link can be
      // anything, so hovering shows where it leads.
      linkHandler: {
        activate: (_e, uri) => api.openExternal(uri),
        hover: (_e, uri) => {
          this.el.title = uri;
        },
        leave: () => this.el.removeAttribute('title'),
      },
      theme: THEME,
    });
    this.term.loadAddon(this.fitAddon);
    this.term.loadAddon(new WebLinksAddon((_e, uri) => api.openExternal(uri)));
    this.term.parser.registerOscHandler(7777, (data) => {
      this.handleOsc(data);
      return true;
    });
    this.term.onData((data) => this.handleInput(data));
    this.term.onWriteParsed(() => {
      this.outputListeners.forEach((l) => l());
      this.trackOutput();
    });
    // the program wants the user: bell, or a notification like in iTerm2 (OSC 9) and Ghostty/WezTerm (OSC 777)
    this.term.onBell(() => this.signal(this.isAgent ? `${this.agentName} needs you` : 'The terminal rang the bell'));
    this.term.parser.registerOscHandler(9, (data) => {
      // OSC 9;4;… is ConEmu's progress bar, 9;9;… its folder: numbers first, no message
      if (!/^\d+;/.test(data) && data.trim()) this.signal(data.trim());
      return true;
    });
    this.term.parser.registerOscHandler(777, (data) => {
      const [kind, title, ...body] = data.split(';');
      if (kind === 'notify') this.signal([title, body.join(';')].filter((s) => s?.trim()).join(': ') || `${this.agentName} needs you`);
      return true;
    });
    this.term.onResize(({ cols, rows }) => {
      if (this.ptyStarted && !this.exited) api.ptyResize(this.id, cols, rows);
    });
    this.term.attachCustomKeyEventHandler((e) => this.handleKey(e));
    // Right-click is PRSM's copy or paste, also when the program in the terminal has turned on mouse
    // tracking. Otherwise xterm reports the click to the program as well, and programs that paste on
    // right-click themselves (Claude Code on Windows and Linux) insert the text a second time.
    this.el.addEventListener(
      'mousedown',
      (e) => {
        if (e.button !== 2 || this.term.modes.mouseTrackingMode === 'none') return;
        e.stopPropagation();
        e.preventDefault();
        this.term.focus();
      },
      true,
    );
    this.el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.term.hasSelection()) {
        api.clipboardWrite(this.term.getSelection());
        this.term.clearSelection();
      } else {
        void this.pasteFromClipboard();
      }
    });
    sessions.set(this.id, this);
  }

  get title(): string {
    if (this.customTitle) return this.customTitle;
    if (this.running && this.runningCommand) return this.runningCommand.length > 28 ? this.runningCommand.slice(0, 27) + '…' : this.runningCommand;
    return baseName(this.cwd) || this.cwd;
  }

  /** Läuft gerade ein KI-Agent im Terminal? (für das ✳ im Tab) */
  get isAgent(): boolean {
    return this.running && /^(claude|codex|opencode|copilot|gemini|aider)(\.cmd|\.exe)?(\s|$)/i.test(this.runningCommand);
  }

  /** "Claude", "Codex" … from the command line of the running agent */
  get agentName(): string {
    const name = /^\S+/.exec(this.runningCommand)?.[0]?.replace(/\.(cmd|exe)$/i, '') ?? 'The agent';
    return name[0]!.toUpperCase() + name.slice(1);
  }

  /** The program wants the user (see SessionHooks.attention); also `prsm notify` of the agent in here. */
  signal(message: string): void {
    if (!this.exited) hooks.attention(this, message);
  }

  /** The user turned to this terminal. */
  clearWaiting(): void {
    if (this.waiting === undefined) return;
    this.waiting = undefined;
    hooks.changed();
  }

  /**
   * An agent that has worked (written output for a while after the user's last key, i.e. not just the
   * echo of typing) and then falls quiet, waits for the user: done, a question, or a permission.
   * Works without any setup in the agent: while they work, agents animate their status line.
   */
  private trackOutput(): void {
    const now = Date.now();
    if (now - this.lastOutput > QUIET_MS) this.burstStart = now;
    this.lastOutput = now;
    clearTimeout(this.quietTimer);
    if (!this.isAgent) return;
    this.quietTimer = setTimeout(() => {
      if (this.isAgent && this.waiting === undefined && this.lastOutput - Math.max(this.burstStart, this.lastInput) >= WORK_MS) {
        this.signal(`${this.agentName} is waiting for you`);
      }
    }, QUIET_MS);
  }

  /** Hängt das Terminal in den sichtbaren Container und startet bei Bedarf die Shell. */
  attach(container: HTMLElement): void {
    if (this.el.parentElement !== container) container.appendChild(this.el);
    if (!this.opened) {
      this.term.open(this.el);
      this.opened = true;
    }
    if (!this.resizeObserver) {
      // höchstens einmal pro Frame anpassen, z. B. beim Ziehen eines Trenners
      let queued = false;
      this.resizeObserver = new ResizeObserver(() => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
          queued = false;
          this.fit();
        });
      });
    }
    this.resizeObserver.observe(this.el);
    this.fit();
    // nach dem Umhängen in eine andere Kachel neu zeichnen
    this.term.refresh(0, this.term.rows - 1);
    if (this.wantsFocus) {
      this.wantsFocus = false;
      this.term.focus();
    }
    this.start();
  }

  /**
   * Starts the shell; attach() does it once the terminal is shown. Terminals that agents open in the
   * background start right away, with the size of `like` (xterm keeps working without a screen).
   */
  start(like?: { cols: number; rows: number }): void {
    if (this.ptyStarted) return;
    this.ptyStarted = true;
    if (like && !this.opened) this.term.resize(Math.max(20, like.cols), Math.max(5, like.rows));
    // Inhalt vom letzten Mal gibt die Shell selbst aus, mit einer Trennlinie darunter
    const restore = this.restored && `${this.restored.text}\n──── Saved ${restoredLabel(this.restored.savedAt)} ────`;
    this.restored = undefined;
    void api.ptyCreate({ id: this.id, cwd: this.cwd, cols: this.term.cols, rows: this.term.rows, restore }).then((info) => {
      if (info) this.shell = info.shell;
    });
  }

  get size(): { cols: number; rows: number } {
    return { cols: this.term.cols, rows: this.term.rows };
  }

  /** Is a command running or about to start? */
  get busy(): boolean {
    return !this.exited && (this.running || this.pending !== undefined);
  }

  /** The last `maxLines` lines as plain text, what is on the screen right now (also a full-screen program). */
  readText(maxLines: number): string {
    return this.linesFrom(0).slice(-maxLines).join('\n');
  }

  /** Output of the running or last command; before it starts, nothing. */
  commandOutput(): string {
    if (this.pending !== undefined) return '';
    const marker = this.commandMarker;
    const from = marker && !marker.isDisposed && marker.line >= 0 ? marker.line + 1 : 0;
    // a server can write a lot: only the last part counts
    return this.linesFrom(from).slice(-1000).join('\n');
  }

  /** Lines of the active buffer from row `from` on, wrapped rows joined, without trailing empty lines */
  private linesFrom(from: number): string[] {
    const buf = this.term.buffer.active;
    const lines: string[] = [];
    for (let y = Math.max(0, from); y < buf.length; y++) {
      const line = buf.getLine(y);
      if (!line) continue;
      const text = line.translateToString(true);
      if (line.isWrapped && lines.length) lines[lines.length - 1] += text;
      else lines.push(text);
    }
    while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();
    return lines;
  }

  /**
   * Waits until the output of the running command matches `pattern`, or without a pattern until the
   * command has finished. Ends early when the command finishes or the terminal exits.
   */
  waitFor(pattern: RegExp | undefined, timeoutMs: number): Promise<{ matched: boolean; match?: string; timedOut: boolean }> {
    return new Promise((resolve) => {
      let queued = false;
      const finish = (r: { matched: boolean; match?: string; timedOut: boolean }): void => {
        this.outputListeners.delete(listener);
        clearTimeout(timer);
        clearInterval(poll);
        resolve(r);
      };
      const check = (): void => {
        queued = false;
        if (pattern) {
          const m = pattern.exec(this.commandOutput());
          if (m) return finish({ matched: true, match: m[0], timedOut: false });
        }
        if (!this.busy) finish({ matched: false, timedOut: false });
      };
      // at most every 100 ms: a server can write many small pieces
      const listener = (): void => {
        if (queued) return;
        queued = true;
        setTimeout(check, 100);
      };
      this.outputListeners.add(listener);
      // the end of a terminal writes nothing
      const poll = setInterval(() => this.exited && check(), 500);
      const timer = setTimeout(() => finish({ matched: false, timedOut: true }), timeoutMs);
      check();
    });
  }

  /** Types text, by default with Enter: at the prompt it runs as a command. */
  sendText(text: string, enter: boolean): void {
    if (this.exited) return;
    if (enter && !this.running && this.pending === undefined) this.runNow(text);
    else api.ptyWrite(this.id, text + (enter ? '\r' : ''));
  }

  /** Ctrl+C */
  interrupt(): void {
    if (this.exited) return;
    if (this.running) this.interrupted = true;
    api.ptyWrite(this.id, '\x03');
  }

  /** Inhalt als Text ohne Farben, höchstens die letzten `maxLines` Zeilen; für den nächsten Start. */
  textForRestore(maxLines: number): string {
    // noch nie angezeigt: den Inhalt vom letzten Mal unverändert weitergeben
    if (this.restored) return this.restored.text;
    const buf = this.term.buffer.normal;
    const lines: string[] = [];
    for (let y = 0; y < buf.length; y++) {
      const line = buf.getLine(y);
      if (!line) continue;
      // ungekürzt lesen, damit Leerzeichen am Umbruch einer langen Zeile erhalten bleiben
      const text = line.translateToString(false);
      if (line.isWrapped && lines.length) lines[lines.length - 1] += text;
      else lines.push(text);
    }
    const trimmed = lines.map((l) => l.trimEnd());
    while (trimmed.length && !trimmed[trimmed.length - 1]) trimmed.pop();
    return trimmed.slice(-maxLines).join('\n');
  }

  /** Was beim nächsten Start in der Eingabezeile stehen soll: der laufende Befehl. */
  get commandForRestore(): string | undefined {
    if (this.running && this.runningCommand) return this.runningCommand;
    // vorgetippt, aber noch nicht wieder gestartet: weiter merken
    return this.unstartedPrefill;
  }

  fit(): void {
    if (!this.opened || this.el.clientWidth < 20 || this.el.clientHeight < 20) return;
    try {
      this.fitAddon.fit();
    } catch {
      // Renderer noch nicht bereit
    }
  }

  focus(): void {
    // Noch nicht im DOM? Dann holt sich das Terminal den Fokus beim Einhängen.
    if (!this.opened || !this.el.isConnected) {
      this.wantsFocus = true;
      return;
    }
    this.term.focus();
  }

  rename(title: string): void {
    this.customTitle = title.trim() || undefined;
    hooks.changed();
  }

  /** Text so einfügen, als hätte man ihn eingefügt (ohne Enter). */
  paste(text: string): void {
    this.term.paste(text);
  }

  /** Befehl im laufenden Shell-Prompt ausführen. */
  runNow(command: string): void {
    if (this.exited) return;
    this.markRunning(command);
    api.ptyWrite(this.id, command + '\r');
  }

  dispose(): void {
    if (!this.exited) {
      this.killedByUser = true;
      api.ptyKill(this.id);
    }
    this.resizeObserver?.disconnect();
    this.inputMarker?.dispose();
    this.commandMarker?.dispose();
    this.outputListeners.clear();
    clearTimeout(this.quietTimer);
    this.term.dispose();
    this.el.remove();
    sessions.delete(this.id);
  }

  handleExit(code: number): void {
    this.exited = true;
    this.running = false;
    if (this.killedByUser) return;
    if (code === 0) {
      hooks.closeRequested(this);
      return;
    }
    this.term.write(`\r\n\x1b[2m[Process exited with code ${code} – press any key to close the tab]\x1b[0m\r\n`);
    hooks.changed();
  }

  private handleOsc(data: string): void {
    const sep = data.indexOf(';');
    const kind = sep < 0 ? data : data.slice(0, sep);
    const payload = sep < 0 ? '' : fromBase64(data.slice(sep + 1));
    if (kind === 'cmd') {
      // "1" or "0" (successful?), line break, command line
      const nl = payload.indexOf('\n');
      if (nl > 0) {
        // Stopped with Ctrl+C (a server, say): that was on purpose, not a failure, even if the shell reports one
        const ok = payload.slice(0, nl) === '1' || this.interrupted;
        const started = this.startedCommand;
        // this.cwd is still the folder in which the command was typed
        hooks.commandFinished(this, started ?? payload.slice(nl + 1), this.cwd, ok, started !== undefined);
      }
      this.startedCommand = undefined;
    } else if (kind === 'run') {
      // die Shell meldet die genaue Eingabezeile; ersetzt, was beim Enter vom Bildschirm gelesen wurde
      if (payload.trim()) {
        this.markRunning(payload);
        // into the history right away: a server often runs until PRSM closes
        this.startedCommand = payload;
        hooks.commandStarted(this, payload, this.cwd);
      }
    } else if (kind === 'prompt') {
      // Git Bash reports C:/…, PRSM works with C:\…
      this.cwd = payload ? normalize(payload) : this.cwd;
      this.running = false;
      this.runningCommand = '';
      this.startedCommand = undefined;
      this.interrupted = false;
      hooks.changed();
    } else if (kind === 'input') {
      this.inputMarker?.dispose();
      this.inputMarker = this.term.registerMarker(0);
      this.inputCol = this.term.buffer.active.cursorX;
      if (this.pending) {
        const command = this.pending;
        this.pending = undefined;
        this.runNow(command);
      } else if (this.prefill) {
        // nur eintippen, nicht ausführen: Enter startet ihn wieder
        const command = this.prefill;
        this.prefill = undefined;
        api.ptyWrite(this.id, command);
      }
    }
  }

  private handleInput(data: string): void {
    // xterm's own answers (focus in/out, device attributes, cursor position) are no keys of the user
    if (!/^\x1b\[[?>]?[\d;]*[cRnIO]$/.test(data)) {
      this.lastInput = Date.now();
      this.clearWaiting();
    }
    if (this.exited) {
      hooks.closeRequested(this);
      return;
    }
    if (!this.running && data.includes('\r')) {
      const text = this.readInputLine().trim();
      if (text) this.markRunning(text);
    }
    if (this.running && data.includes('\x03')) this.interrupted = true;
    api.ptyWrite(this.id, data);
  }

  private markRunning(command: string): void {
    this.unstartedPrefill = undefined;
    // the output of this command starts below the current line (once per command: the shell reports it again)
    if (!this.running) {
      this.commandMarker?.dispose();
      this.commandMarker = this.term.registerMarker(0);
    }
    this.running = true;
    this.runningCommand = command.split('\n')[0]!.trim();
    hooks.changed();
  }

  /** Liest die aktuelle Eingabezeile hinter dem Prompt aus dem Terminalpuffer. */
  private readInputLine(): string {
    const marker = this.inputMarker;
    if (!marker || marker.isDisposed || marker.line < 0) return '';
    const buf = this.term.buffer.active;
    const endY = buf.baseY + buf.cursorY;
    let text = '';
    for (let y = marker.line; y <= endY; y++) {
      const line = buf.getLine(y);
      if (!line) continue;
      const part = line.translateToString(true, y === marker.line ? this.inputCol : 0);
      text += (y > marker.line && !line.isWrapped ? '\n' : '') + part;
    }
    return text;
  }

  /**
   * Copy and paste. Windows and Linux: Ctrl+C copies when something is selected (otherwise it
   * interrupts as usual), Ctrl+Shift+C always; Ctrl+V and Ctrl+Shift+V paste. Mac: ⌘C and ⌘V,
   * Ctrl+C always goes to the shell.
   */
  private handleKey(e: KeyboardEvent): boolean {
    if (e.type !== 'keydown' || !isMod(e) || e.altKey || (!IS_MAC && e.getModifierState('AltGraph'))) return true;
    const key = e.key.toLowerCase();
    if (key === 'c' && (IS_MAC || e.shiftKey || this.term.hasSelection())) {
      if (this.term.hasSelection()) {
        api.clipboardWrite(this.term.getSelection());
        this.term.clearSelection();
      }
      e.preventDefault();
      return false;
    }
    if (key === 'v') {
      e.preventDefault();
      void this.pasteFromClipboard();
      return false;
    }
    return true;
  }

  private async pasteFromClipboard(): Promise<void> {
    const text = await api.clipboardRead();
    if (text) {
      this.term.paste(text);
      return;
    }
    // Kein Text, aber ein Bild (z. B. Screenshot): als Datei ablegen und den Pfad einfügen
    const path = await api.clipboardImage();
    if (path) this.term.paste(/\s/.test(path) ? `"${path}"` : path);
  }
}
