/**
 * `prsm`: PRSM's command line for agents (and people) in its terminals. `prsm mcp` offers the same
 * functions as an MCP server over stdio, for agents that prefer tools.
 *
 * Plain Node, no Electron: resources/bin/prsm and prsm.cmd start it with PRSM's own Electron as Node
 * (PRSM_NODE, ELECTRON_RUN_AS_NODE), otherwise with `node`. It sends every request to the control
 * server of the window (control.ts) named in PRSM_IPC; PRSM_TERMINAL tells PRSM which terminal asks.
 * Nothing here waits for the user: pages store their results as files, the agent reads them later.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { request } from 'node:http';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

type Args = Record<string, unknown>;

interface Tool {
  /** MCP name */
  name: string;
  /** method of the control server */
  method: string;
  description: string;
  properties: Record<string, object>;
  required?: string[];
  /** absolute paths, checks before sending */
  prepare?(args: Args): Args;
  format(result: any, args: Args): string;
  /** the answer counts as failed (exit code 1, isError) */
  failed?(result: any): boolean;
  /** MCP: the answer also carries this PNG as an image, so the agent sees it right away */
  image?(result: any): string | undefined;
}

interface Problem {
  level: string;
  message: string;
  source?: string;
}

function problemLines(problems: Problem[]): string {
  return problems.map((p) => `${p.level === 'error' ? 'ERROR' : 'warning'}: ${p.message}${p.source && !p.message.includes(p.source) ? `  (${p.source})` : ''}`).join('\n');
}

/** A web view ID stays as it is; a URL too; a file becomes an absolute path that must exist. */
function pageTarget(target: string): string {
  if (/^web-[\w-]+$/.test(target) || /^https?:\/\//i.test(target)) return target;
  const path = resolve(process.cwd(), target);
  if (!existsSync(path) || !statSync(path).isFile()) throw new Error(`No such file: ${path}`);
  return path;
}

const PLACEMENT = {
  type: 'string',
  enum: ['tab', 'right', 'below'],
  description: 'tab: a new tab next to yours (default); right/below: split your own pane and show it beside you',
};
const FOCUS = { type: 'boolean', description: 'Switch to it and take the keyboard focus. Default false: the user keeps working where they are; the tab gets a dot.' };
const TERMINAL_ID = { type: 'string', description: 'Terminal ID, e.g. from terminal_open or terminal_list' };

const ownTerminalsOnly = 'Works only on terminals an agent opened with terminal_open, not on the user’s own.';

function status(t: { exited?: boolean; running?: boolean; command?: string }): string {
  if (t.exited) return 'exited';
  return t.running ? `running: ${t.command ?? ''}` : 'idle';
}

const TOOLS: Tool[] = [
  {
    name: 'terminal_open',
    method: 'terminal.open',
    description:
      'Open a new PRSM terminal and run a command in it, e.g. a dev server, a watcher or a long build. It runs on its own, so your shell stays free; the user sees it as a tab. Returns its ID: read its output with terminal_read, wait for a line with terminal_wait.',
    properties: {
      command: { type: 'string', description: 'Command line to run, e.g. "npm run dev". Omit for an empty shell.' },
      cwd: { type: 'string', description: 'Folder to start in (default: your current folder)' },
      title: { type: 'string', description: 'Tab title, e.g. "dev server"' },
      placement: PLACEMENT,
      focus: FOCUS,
    },
    prepare(args) {
      const cwd = resolve(process.cwd(), String(args.cwd ?? '.'));
      if (!existsSync(cwd) || !statSync(cwd).isDirectory()) throw new Error(`Not a folder: ${cwd}`);
      return { ...args, cwd };
    },
    format: (r: { id: string; placement: string }) =>
      `Opened terminal ${r.id} (${r.placement === 'tab' ? 'new tab' : 'beside you'}). Its output: terminal_read / prsm terminal read ${r.id}`,
  },
  {
    name: 'terminal_list',
    method: 'terminal.list',
    description: 'List the terminals of this project: ID, title, folder, whether a command runs, and which ones agents opened.',
    properties: {},
    format: (r: { terminals: { id: string; title: string; cwd: string; running: boolean; exited: boolean; command: string; agent: boolean; caller: boolean }[] }) =>
      r.terminals.length
        ? r.terminals
            .map((t) => `${t.id}  ${t.title}  [${status(t)}]  ${t.cwd}${t.caller ? '  (you)' : t.agent ? '  (opened by an agent)' : ''}`)
            .join('\n')
        : 'No terminals.',
  },
  {
    name: 'terminal_read',
    method: 'terminal.read',
    description: 'Read the last lines of a terminal of this project as plain text (what the user sees, without colors).',
    properties: { id: TERMINAL_ID, lines: { type: 'number', description: 'How many lines from the end (default 80, at most 2000)' } },
    required: ['id'],
    format: (r: { id: string; text: string; running: boolean; exited: boolean; command: string }) => `[${r.id} – ${status(r)}]\n${r.text}`,
  },
  {
    name: 'terminal_wait',
    method: 'terminal.wait',
    description:
      'Wait until the output of the command running in a terminal matches a regular expression (case-insensitive), e.g. "ready|Local:" for a dev server, or without a pattern until the command has finished. Returns early when the command ends, with its last lines.',
    properties: {
      id: TERMINAL_ID,
      pattern: { type: 'string', description: 'Regular expression to wait for; omit to wait until the command finishes' },
      timeout: { type: 'number', description: 'Seconds (default 60, at most 600)' },
    },
    required: ['id'],
    format(r: { matched: boolean; match?: string; timedOut: boolean; running: boolean; exited: boolean; tail: string }) {
      const head = r.matched
        ? `Matched: ${r.match}`
        : r.timedOut
          ? 'Timed out; the command is still running.'
          : r.exited
            ? 'The terminal has exited.'
            : 'The command has finished.';
      return r.tail ? `${head}\n--- last lines ---\n${r.tail}` : head;
    },
    failed: (r: { matched: boolean; timedOut: boolean; pattern?: boolean }) => r.timedOut || (r.pattern === true && !r.matched),
  },
  {
    name: 'terminal_send',
    method: 'terminal.send',
    description: `Type text into a terminal, by default followed by Enter (e.g. "rs" for nodemon, or the next command). ${ownTerminalsOnly}`,
    properties: { id: TERMINAL_ID, text: { type: 'string', description: 'Text to type' }, enter: { type: 'boolean', description: 'Press Enter afterwards (default true)' } },
    required: ['id', 'text'],
    format: (_r, a) => `Sent to ${String(a.id)}.`,
  },
  {
    name: 'terminal_stop',
    method: 'terminal.stop',
    description: `Stop the command running in a terminal (Ctrl+C); the terminal stays open. ${ownTerminalsOnly}`,
    properties: { id: TERMINAL_ID },
    required: ['id'],
    format: (_r, a) => `Sent Ctrl+C to ${String(a.id)}.`,
  },
  {
    name: 'terminal_close',
    method: 'terminal.close',
    description: `Close a terminal and end what runs in it. ${ownTerminalsOnly}`,
    properties: { id: TERMINAL_ID },
    required: ['id'],
    format: (_r, a) => `Closed ${String(a.id)}.`,
  },
  {
    name: 'view_open',
    method: 'view.open',
    description:
      'Show an HTML file or a local dev server (http://localhost:…) in a PRSM tab, to show the user something: a preview, a mockup, a page to review and rate options. A file reloads by itself whenever it or something it loaded changes; you never need to open it again. In the page, window.prsm.save(name, data) stores data as <name>.json next to the page and window.prsm.load(name) reads it back; downloads land next to the page. Read those files when you need the results – nothing waits for the user.',
    properties: {
      target: { type: 'string', description: 'Path of an .html file (relative to your folder or absolute) or a URL on localhost' },
      title: { type: 'string', description: 'Tab title (default: the file name)' },
      placement: PLACEMENT,
      focus: FOCUS,
    },
    required: ['target'],
    prepare(args) {
      const target = String(args.target ?? '');
      if (/^https?:\/\//i.test(target)) return args;
      const path = resolve(process.cwd(), target);
      if (!existsSync(path) || !statSync(path).isFile()) throw new Error(`No such file: ${path}`);
      return { ...args, target: path };
    },
    format: (r: { id: string; reused: boolean }, a) => `${r.reused ? 'Already open' : 'Opened'}: ${String(a.target)} (view ${r.id}).`,
  },
  {
    name: 'view_screenshot',
    method: 'view.screenshot',
    description:
      'Take a screenshot of an HTML page or local dev server to check what you built, before or after showing it to the user. Renders it in a window of its own that is never shown, so the user’s tabs stay as they are. Returns the PNG (as an image and its path) and the console errors and missing files while loading.',
    properties: {
      target: { type: 'string', description: 'A view ID (view_open, view_list), an .html file or a URL on localhost' },
      width: { type: 'number', description: 'Width in pixels (default 1280)' },
      height: { type: 'number', description: 'Height in pixels (default 800)' },
      full: { type: 'boolean', description: 'The whole page instead of the first screen' },
      wait: { type: 'number', description: 'Milliseconds to wait after loading, e.g. for animations (default 500)' },
    },
    required: ['target'],
    prepare: (args) => ({ ...args, target: pageTarget(String(args.target ?? '')) }),
    format: (r: { path: string; width: number; height: number; problems: Problem[] }) =>
      `Screenshot (${r.width}×${r.height}): ${r.path}` +
      (r.problems.length ? `\n${r.problems.length} problem(s) while loading:\n${problemLines(r.problems)}` : '\nNo console errors or missing files while loading.'),
    image: (r: { path: string }) => r.path,
  },
  {
    name: 'view_errors',
    method: 'view.errors',
    description:
      'Console errors, uncaught exceptions and missing files of a page open in a PRSM view, since it last loaded (it reloads whenever its files change). Use it after changing a page the user is looking at.',
    properties: { target: { type: 'string', description: 'A view ID (view_open, view_list), or the file or URL of an open view' } },
    required: ['target'],
    prepare: (args) => ({ ...args, target: pageTarget(String(args.target ?? '')) }),
    format: (r: { loadedAt: number | null; problems: Problem[]; open: boolean }) => {
      if (!r.open) return 'This page is not open in a PRSM view. view_screenshot loads it and reports its errors.';
      const since = r.loadedAt ? ` since it loaded at ${new Date(r.loadedAt).toLocaleTimeString()}` : '';
      return r.problems.length ? `${r.problems.length} problem(s)${since}:\n${problemLines(r.problems)}` : `No console errors or missing files${since}.`;
    },
    failed: (r: { problems: Problem[] }) => r.problems.some((p) => p.level === 'error'),
  },
  {
    name: 'notify',
    method: 'notify',
    description:
      'Tell the user that you need them or that something is ready for them, e.g. after a long task or when a page is waiting for their review. Puts a dot on your tab and a badge on the project, and shows a desktop notification while PRSM is in the background. Don’t wait for an answer.',
    properties: {
      message: { type: 'string', description: 'Short message, e.g. "Rating page ready: 6 icon variants"' },
    },
    required: ['message'],
    format: () => 'The user has been notified.',
  },
  {
    name: 'view_list',
    method: 'view.list',
    description: 'List the HTML views open in this project.',
    properties: {},
    format: (r: { views: { id: string; target: string; title: string }[] }) =>
      r.views.length ? r.views.map((v) => `${v.id}  ${v.title}  ${v.target}`).join('\n') : 'No views open.',
  },
  {
    name: 'view_close',
    method: 'view.close',
    description: 'Close an HTML view.',
    properties: { id: { type: 'string', description: 'View ID from view_open or view_list' } },
    required: ['id'],
    format: (_r, a) => `Closed ${String(a.id)}.`,
  },
];

const insidePrsm = (): boolean => !!(process.env.PRSM_IPC && process.env.PRSM_TOKEN && process.env.PRSM_TERMINAL);

function call(method: string, params: Args): Promise<any> {
  if (!insidePrsm()) return Promise.reject(new Error('Not inside a PRSM terminal: PRSM_IPC, PRSM_TOKEN or PRSM_TERMINAL is missing.'));
  const body = JSON.stringify({ ...params, caller: process.env.PRSM_TERMINAL });
  return new Promise((resolvePromise, reject) => {
    const req = request(
      {
        socketPath: process.env.PRSM_IPC,
        path: `/v1/${method}`,
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), authorization: `Bearer ${process.env.PRSM_TOKEN}` },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          try {
            const answer = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { ok: boolean; result?: unknown; error?: string };
            if (answer.ok) resolvePromise(answer.result);
            else reject(new Error(answer.error ?? 'Unknown error'));
          } catch {
            reject(new Error(`Unexpected answer from PRSM (HTTP ${res.statusCode}).`));
          }
        });
      },
    );
    req.on('error', (e: NodeJS.ErrnoException) => reject(new Error(`PRSM is not reachable (${e.code ?? e.message}). Was the window closed or restarted?`)));
    req.end(body);
  });
}

async function run(tool: Tool, args: Args): Promise<{ text: string; failed: boolean; result: unknown }> {
  const prepared = tool.prepare ? tool.prepare(args) : args;
  const result = await call(tool.method, prepared);
  return { text: tool.format(result, prepared), failed: tool.failed?.(result) ?? false, result };
}

function version(): string {
  try {
    return (JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8')) as { version?: string }).version ?? '0';
  } catch {
    return '0';
  }
}

// ---------------------------------------------------------------- MCP over stdio

const MCP_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const MCP_INSTRUCTIONS = insidePrsm()
  ? 'You are running inside a terminal of PRSM, a desktop app with terminal tabs per project. ' +
    'Start long-running commands (dev servers, watchers) with terminal_open instead of blocking your own shell, then use terminal_wait / terminal_read on them. ' +
    'Show the user HTML pages (previews, mockups, pages to review or choose between options) with view_open: the page reloads whenever you change its files. ' +
    'Pages store the user’s choices with window.prsm.save(name, data) as <name>.json next to the page. ' +
    'The user reviews such pages whenever they like; never wait for them, read the JSON file when you need it. ' +
    'New tabs open in the background and don’t take the keyboard focus unless you ask for it.'
  : 'Not running inside a PRSM terminal: no tools.';

function serveMcp(): void {
  const out = (msg: object): void => void process.stdout.write(JSON.stringify(msg) + '\n');
  const reply = (id: unknown, result: object): void => out({ jsonrpc: '2.0', id, result });
  const fail = (id: unknown, code: number, message: string): void => out({ jsonrpc: '2.0', id, error: { code, message } });

  const handle = async (msg: { id?: unknown; method?: string; params?: any }): Promise<void> => {
    const { id, method, params } = msg;
    if (id === undefined || id === null) return; // notification
    switch (method) {
      case 'initialize': {
        const asked = String(params?.protocolVersion ?? '');
        return reply(id, {
          protocolVersion: MCP_VERSIONS.includes(asked) ? asked : MCP_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'prsm', title: 'PRSM', version: version() },
          instructions: MCP_INSTRUCTIONS,
        });
      }
      case 'ping':
        return reply(id, {});
      case 'tools/list':
        return reply(id, {
          tools: insidePrsm()
            ? TOOLS.map((t) => ({
                name: t.name,
                description: t.description,
                inputSchema: { type: 'object', properties: t.properties, ...(t.required ? { required: t.required } : {}) },
              }))
            : [],
        });
      case 'tools/call': {
        const tool = TOOLS.find((t) => t.name === params?.name);
        if (!tool) return fail(id, -32602, `Unknown tool: ${String(params?.name)}`);
        try {
          const { text, failed, result } = await run(tool, (params?.arguments as Args) ?? {});
          const content: object[] = [{ type: 'text', text }];
          const image = tool.image?.(result);
          if (image) {
            try {
              content.unshift({ type: 'image', data: readFileSync(image).toString('base64'), mimeType: 'image/png' });
            } catch {
              // then only the path
            }
          }
          return reply(id, { content, ...(failed ? { isError: true } : {}) });
        } catch (e) {
          return reply(id, { content: [{ type: 'text', text: (e as Error).message }], isError: true });
        }
      }
      default:
        return fail(id, -32601, `Method not found: ${String(method)}`);
    }
  };

  // when the client closes stdin, finish the answers still on their way, then end
  let open = 0;
  let closed = false;
  const lines = createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    if (!line.trim()) return;
    let msg: { id?: unknown; method?: string; params?: unknown };
    try {
      msg = JSON.parse(line) as typeof msg;
    } catch {
      return fail(null, -32700, 'Parse error');
    }
    open++;
    void handle(msg as { id?: unknown; method?: string; params?: any }).finally(() => {
      open--;
      if (closed && open === 0) process.exit(0);
    });
  });
  lines.on('close', () => {
    closed = true;
    if (open === 0) process.exit(0);
  });
}

// ---------------------------------------------------------------- command line

const HELP = `prsm – control PRSM from its terminals (for agents and people)

  prsm terminal open [options] [COMMAND...]   run COMMAND in a new PRSM terminal (dev server, watcher …)
        --title NAME   tab title          --cwd DIR   start folder (default: here)
        --right | --below   beside this terminal instead of a new tab
        --focus        switch to it (default: opens in the background)
  prsm terminal list                          terminals of this project
  prsm terminal read ID [--lines N]           last lines of a terminal as text
  prsm terminal wait ID [--for REGEX] [--timeout SECONDS]
                                              wait for output (case-insensitive) or until the command ends
  prsm terminal send ID TEXT [--no-enter]     type into a terminal an agent opened
  prsm terminal stop ID                       Ctrl+C in a terminal an agent opened
  prsm terminal close ID                      close a terminal an agent opened

  prsm open FILE|URL [options]                show an HTML file or http://localhost:… in a PRSM tab
        --title NAME  --right | --below  --focus
                                              files reload by themselves when they change
  prsm view list | prsm view close ID
  prsm screenshot ID|FILE|URL [--width N] [--height N] [--full] [--wait MS]
                                              PNG of a page, rendered where the user doesn't see it
  prsm view errors ID|FILE|URL                console errors and missing files of an open view

  prsm notify MESSAGE                         dot on your tab, desktop notification if PRSM is in the background

  prsm mcp                                    the same as an MCP server (stdio)
  Add --json for the raw answer.

In a page shown by PRSM:
  await prsm.save('choices', data)   writes choices.json next to the page
  await prsm.load('choices')         reads it back (null if missing)
  Downloads (<a download>) land next to the page. CSS variables: --prsm-bg, --prsm-surface,
  --prsm-border, --prsm-text, --prsm-muted, --prsm-accent (the project color) …
`;

const VALUE_OPTIONS = new Set(['title', 'cwd', 'lines', 'for', 'timeout', 'width', 'height', 'wait']);
const FLAG_OPTIONS = new Set(['right', 'below', 'focus', 'no-enter', 'json', 'full']);

class UsageError extends Error {}

/** Options until the first plain argument; with `restIsCommand` everything from there on is the command. */
function parse(argv: string[], restIsCommand: boolean): { opts: Record<string, string | true>; rest: string[] } {
  const opts: Record<string, string | true> = {};
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--') {
      rest.push(...argv.slice(i + 1));
      break;
    }
    const m = /^--([\w-]+)(?:=(.*))?$/s.exec(arg);
    if (m && !(restIsCommand && rest.length)) {
      const name = m[1]!;
      if (VALUE_OPTIONS.has(name)) {
        const value = m[2] ?? argv[++i];
        if (value === undefined) throw new UsageError(`--${name} needs a value`);
        opts[name] = value;
      } else if (FLAG_OPTIONS.has(name)) opts[name] = true;
      else throw new UsageError(`Unknown option --${name}`);
    } else {
      rest.push(arg);
      if (restIsCommand) {
        rest.push(...argv.slice(i + 1));
        break;
      }
    }
  }
  return { opts, rest };
}

const placementOf = (o: Record<string, string | true>): string => (o.right ? 'right' : o.below ? 'below' : 'tab');
const str = (v: string | true | undefined): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: string | true | undefined): number | undefined => {
  if (typeof v !== 'string') return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new UsageError(`Not a number: ${v}`);
  return n;
};

function need(rest: string[], what: string): string {
  const v = rest[0];
  if (!v) throw new UsageError(`Missing ${what}`);
  return v;
}

/** Command line → tool and arguments */
function toolFor(argv: string[]): { tool: Tool; args: Args; json: boolean } {
  let [group, action, ...more] = argv;
  // short forms: prsm open …, prsm screenshot …, prsm notify …
  if (group === 'open' || group === 'screenshot' || group === 'notify') {
    more = action === undefined ? [] : [action, ...more];
    action = group === 'notify' ? undefined : group;
    group = group === 'notify' ? 'notify' : 'view';
  }
  const name = action === undefined ? group! : `${group}_${action}`;
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new UsageError(`Unknown command: ${argv.slice(0, 2).join(' ')}`);
  const { opts, rest } = parse(more, name === 'terminal_open');
  let args: Args = {};
  switch (name) {
    case 'terminal_open':
      args = { command: rest.join(' ') || undefined, cwd: str(opts.cwd), title: str(opts.title), placement: placementOf(opts), focus: !!opts.focus };
      break;
    case 'terminal_read':
      args = { id: need(rest, 'terminal ID'), lines: num(opts.lines) };
      break;
    case 'terminal_wait':
      args = { id: need(rest, 'terminal ID'), pattern: str(opts.for), timeout: num(opts.timeout) };
      break;
    case 'terminal_send':
      args = { id: need(rest, 'terminal ID'), text: rest.slice(1).join(' '), enter: !opts['no-enter'] };
      break;
    case 'terminal_stop':
    case 'terminal_close':
    case 'view_close':
      args = { id: need(rest, 'ID') };
      break;
    case 'view_open':
      args = { target: need(rest, 'file or URL'), title: str(opts.title), placement: placementOf(opts), focus: !!opts.focus };
      break;
    case 'view_screenshot':
      args = { target: need(rest, 'view ID, file or URL'), width: num(opts.width), height: num(opts.height), full: !!opts.full, wait: num(opts.wait) };
      break;
    case 'view_errors':
      args = { target: need(rest, 'view ID, file or URL') };
      break;
    case 'notify':
      args = { message: need(rest, 'message') && rest.join(' ') };
      break;
  }
  return { tool, args, json: !!opts.json };
}

async function main(): Promise<void> {
  // the PowerShell function `prsm` (resources/shell/prsm.ps1) hands over its arguments as JSON:
  // passing them to a native program would mangle quotes
  let argv = process.argv.slice(2);
  if (process.env.PRSM_ARGS) {
    try {
      argv = (JSON.parse(process.env.PRSM_ARGS) as unknown[]).map(String);
    } catch {
      // dann die echten Argumente
    }
    delete process.env.PRSM_ARGS;
  }
  if (argv[0] === 'mcp') return serveMcp();
  if (!argv.length || ['help', '--help', '-h'].includes(argv[0]!)) {
    process.stdout.write(HELP);
    return;
  }
  try {
    const { tool, args, json } = toolFor(argv);
    const { text, failed, result } = await run(tool, args);
    process.stdout.write((json ? JSON.stringify(result, null, 2) : text) + '\n');
    process.exitCode = failed ? 1 : 0;
  } catch (e) {
    process.stderr.write(`prsm: ${(e as Error).message}\n`);
    if (e instanceof UsageError) process.stderr.write('See: prsm help\n');
    process.exitCode = e instanceof UsageError ? 2 : 1;
  }
}

void main();
