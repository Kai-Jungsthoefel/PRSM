/**
 * Requests of agents in PRSM's terminals (`prsm …` and its MCP server, src/main/cli.ts) arrive here
 * through the control server (src/main/control.ts). `caller` is the terminal the agent runs in: it
 * decides the project, and new tabs open next to it.
 *
 * Agents may read every terminal of their project, but only type into, stop or close terminals
 * that an agent opened: never the user's own, never another agent's session.
 */
import { api } from './api';
import { pathKey } from './paths';
import { closeView, openAgentTerminal, openWebView, projectById, projectViews, viewTitle, type Placement } from './store';
import { getSession, type TerminalSession } from './terminals';

type Params = Record<string, unknown>;

class RequestError extends Error {}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const placementOf = (v: unknown): Placement => (v === 'right' || v === 'below' ? v : 'tab');
const LOCAL_URL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;

function callerOf(p: Params): TerminalSession {
  const caller = getSession(str(p.caller) ?? '');
  if (!caller) throw new RequestError('Unknown terminal: run this inside a terminal of the PRSM window that is open now.');
  return caller;
}

/** A terminal of the caller's project */
function terminalOf(caller: TerminalSession, p: Params): TerminalSession {
  const id = str(p.id);
  const session = id ? getSession(id) : undefined;
  if (!session || session.projectId !== caller.projectId) throw new RequestError(`No terminal ${id ?? '(missing ID)'} in this project. See terminal_list / prsm terminal list.`);
  return session;
}

/** A terminal an agent opened, and not the caller's own */
function controllable(caller: TerminalSession, p: Params): TerminalSession {
  const session = terminalOf(caller, p);
  if (session === caller) throw new RequestError('That is your own terminal.');
  if (!session.openedBy) throw new RequestError(`Terminal ${session.id} belongs to the user: agents may only control terminals an agent opened. Ask the user instead.`);
  return session;
}

/**
 * A page for view.screenshot / view.errors: a web view of the project by ID, or a file (absolute,
 * the command line resolved it) or a local URL. `open`: shown in a view of this project.
 */
function pageOf(caller: TerminalSession, p: Params): { target: string; open: boolean } {
  const given = str(p.target);
  if (!given) throw new RequestError('target is missing.');
  const views = projectViews(caller.projectId).flatMap((v) => (v.kind === 'web' ? [v] : []));
  const byId = views.find((v) => v.id === given);
  if (byId) return { target: byId.target, open: true };
  if (/^web-[\w-]+$/.test(given)) throw new RequestError(`No view ${given} in this project. See view_list / prsm view list.`);
  if (/^[a-z][\w+.-]*:\/\//i.test(given) && !LOCAL_URL.test(given)) throw new RequestError('Only files and local dev servers (http://localhost:…) can be shown.');
  const open = views.some((v) => (/^https?:/i.test(given) ? v.target === given : pathKey(v.target) === pathKey(given)));
  return { target: given, open };
}

function status(s: TerminalSession): { running: boolean; exited: boolean; command: string } {
  return { running: s.busy, exited: s.exited, command: s.runningCommand };
}

const handlers: Record<string, (p: Params) => unknown> = {
  'terminal.open'(p) {
    const caller = callerOf(p);
    const opened = openAgentTerminal(caller.projectId, {
      cwd: str(p.cwd),
      command: str(p.command),
      title: str(p.title),
      besideId: caller.id,
      placement: placementOf(p.placement),
      focus: p.focus === true,
      openedBy: caller.id,
    });
    if (!opened) throw new RequestError('The project of this terminal is not open.');
    return { id: opened.session.id, placement: opened.placement };
  },

  'terminal.list'(p) {
    const caller = callerOf(p);
    const terminals = projectViews(caller.projectId)
      .map((v) => (v.kind === 'terminal' ? getSession(v.id) : undefined))
      .filter((s): s is TerminalSession => !!s)
      .map((s) => ({ id: s.id, title: s.title, cwd: s.cwd, ...status(s), agent: !!s.openedBy, caller: s === caller }));
    return { terminals };
  },

  'terminal.read'(p) {
    const session = terminalOf(callerOf(p), p);
    const lines = typeof p.lines === 'number' && p.lines > 0 ? Math.min(Math.floor(p.lines), 2000) : 80;
    return { id: session.id, text: session.readText(lines), ...status(session) };
  },

  async 'terminal.wait'(p) {
    const session = terminalOf(callerOf(p), p);
    let pattern: RegExp | undefined;
    const source = str(p.pattern);
    if (source) {
      try {
        pattern = new RegExp(source, 'i');
      } catch (e) {
        throw new RequestError(`Invalid regular expression: ${(e as Error).message}`);
      }
    }
    const seconds = typeof p.timeout === 'number' && p.timeout > 0 ? Math.min(p.timeout, 600) : 60;
    const result = await session.waitFor(pattern, seconds * 1000);
    const tail = session.commandOutput().split('\n').slice(-30).join('\n');
    return { ...result, ...status(session), pattern: !!pattern, tail };
  },

  'terminal.send'(p) {
    const session = controllable(callerOf(p), p);
    if (typeof p.text !== 'string') throw new RequestError('text is missing.');
    session.sendText(p.text, p.enter !== false);
    return {};
  },

  'terminal.stop'(p) {
    controllable(callerOf(p), p).interrupt();
    return {};
  },

  'terminal.close'(p) {
    const session = controllable(callerOf(p), p);
    closeView(session.projectId, session.id);
    return {};
  },

  'view.open'(p) {
    const caller = callerOf(p);
    const target = str(p.target);
    if (!target) throw new RequestError('target is missing.');
    if (/^[a-z][\w+.-]*:\/\//i.test(target) && !LOCAL_URL.test(target)) {
      throw new RequestError('Only files and local dev servers (http://localhost:…, http://127.0.0.1:…) can be shown.');
    }
    const opened = openWebView(caller.projectId, target, {
      title: str(p.title),
      besideId: caller.id,
      placement: placementOf(p.placement),
      focus: p.focus === true,
    });
    if (!opened) throw new RequestError('The project of this terminal is not open.');
    return opened;
  },

  async 'view.screenshot'(p) {
    const caller = callerOf(p);
    const project = projectById(caller.projectId);
    const { target } = pageOf(caller, p);
    const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    return api.webViewCapture(target, project?.path ?? '', project?.color ?? '', {
      width: num(p.width) ?? 1280,
      height: num(p.height) ?? 800,
      full: p.full === true,
      wait: num(p.wait) ?? 500,
    });
  },

  async 'view.errors'(p) {
    const { target, open } = pageOf(callerOf(p), p);
    return { ...(await api.webViewProblems(target)), open };
  },

  notify(p) {
    const caller = callerOf(p);
    const message = str(p.message);
    if (!message) throw new RequestError('message is missing.');
    caller.signal(message.slice(0, 300));
    return {};
  },

  'view.list'(p) {
    const caller = callerOf(p);
    const views = projectViews(caller.projectId).flatMap((v) => (v.kind === 'web' ? [{ id: v.id, target: v.target, title: viewTitle(v) }] : []));
    return { views };
  },

  'view.close'(p) {
    const caller = callerOf(p);
    const id = str(p.id);
    if (!projectViews(caller.projectId).some((v) => v.kind === 'web' && v.id === id)) throw new RequestError(`No view ${id ?? '(missing ID)'} in this project.`);
    closeView(caller.projectId, id!);
    return {};
  },
};

export function initControl(): void {
  api.onControlRequest((id, method, params) => {
    const handler = handlers[method];
    if (!handler) {
      api.controlRespond(id, { ok: false, error: `Unknown request: ${method}. Is PRSM older than this command line?` });
      return;
    }
    void (async () => {
      try {
        api.controlRespond(id, { ok: true, result: (await handler(params)) ?? {} });
      } catch (e) {
        api.controlRespond(id, { ok: false, error: e instanceof RequestError ? e.message : `PRSM: ${(e as Error).message}` });
      }
    })();
  });
}
