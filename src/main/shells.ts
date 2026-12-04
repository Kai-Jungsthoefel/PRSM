import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { ShellKind } from '../shared/types';

/**
 * Which shell a terminal gets and how it starts.
 *
 * The startup scripts live in resources/shell (prsm.ps1, bash/prsm.bash, zsh/.zshrc …). They load
 * the user's usual startup files and then send invisible OSC sequences (number 7777) to the app,
 * each payload in Base64:
 *   cmd    – the last command run: "1" or "0" (successful?), line break, command line
 *   prompt – the current folder
 *   input  – the input line starts here (no payload)
 *   run    – this input line is about to run (more exact than what is on the screen:
 *            a wrapped prompt shifts when the terminal is resized)
 * The shell prints the content from last time (PRSM_RESTORE_FILE) itself: on Windows, ConPTY
 * clears whatever the app writes into the terminal before the shell starts.
 *
 * Which shell: on Windows PowerShell 7 (pwsh), otherwise Windows PowerShell; on macOS and Linux the
 * user's shell ($SHELL) if it is bash, zsh or pwsh, otherwise zsh (macOS) or bash (Linux).
 * PRSM_SHELL picks another one, e.g. PRSM_SHELL=pwsh, or PRSM_SHELL=bash for Git's bash on Windows.
 */

export interface ShellLaunch {
  kind: ShellKind;
  file: string;
  args: string[];
  /** additional environment variables for the shell */
  env: Record<string, string>;
}

export interface ShellOptions {
  /** folder with the startup scripts (resources/shell) */
  scriptDir: string;
  platform?: NodeJS.Platform;
  /** environment to read PRSM_SHELL, SHELL and ZDOTDIR from */
  env?: NodeJS.ProcessEnv;
  /** start as a login shell; default: only on macOS, as usual there (otherwise e.g. Homebrew is missing from PATH) */
  login?: boolean;
}

export function shellKind(file: string): ShellKind | null {
  const name = basename(file.replace(/\\/g, '/')).toLowerCase().replace(/\.exe$/, '');
  if (name === 'bash') return 'bash';
  if (name === 'zsh') return 'zsh';
  if (name === 'pwsh' || name === 'pwsh-preview' || name === 'powershell') return 'pwsh';
  return null;
}

/** All places of a program in PATH, in PATH order. */
function whichAll(name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  if (platform === 'win32') {
    try {
      const out = execFileSync('where.exe', [name], { encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
      return out
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && existsSync(l));
    } catch {
      return [];
    }
  }
  return (env.PATH ?? '')
    .split(':')
    .filter(Boolean)
    .map((dir) => join(dir, name))
    .filter((file) => existsSync(file));
}

const which = (name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null => whichAll(name, env, platform)[0] ?? null;

/**
 * The bash of Git for Windows (Git\bin\bash.exe). Depending on PATH, git.exe is in Git\cmd or
 * Git\mingw64\bin. Not the bash.exe from System32: that one starts WSL.
 */
function gitBash(env: NodeJS.ProcessEnv): string | null {
  const roots: string[] = [];
  for (const git of whichAll('git.exe', env, 'win32')) {
    for (let dir = dirname(git), i = 0; i < 3; i++, dir = dirname(dir)) roots.push(dir);
  }
  roots.push(join(env.ProgramFiles ?? 'C:\\Program Files', 'Git'));
  if (env.LOCALAPPDATA) roots.push(join(env.LOCALAPPDATA, 'Programs', 'Git'));
  for (const root of roots) {
    const bash = join(root, 'bin', 'bash.exe');
    if (existsSync(bash) && existsSync(join(root, 'usr', 'bin'))) return bash;
  }
  return null;
}

/** PRSM_SHELL: a path or a name like "pwsh", "bash" or "zsh". */
function requestedShell(value: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null {
  const kind = shellKind(value);
  if (!kind) return null;
  if (/[\\/]/.test(value)) return existsSync(value) ? value : null;
  if (platform !== 'win32') return which(value, env, platform);
  if (kind === 'bash') return gitBash(env);
  return which(value.toLowerCase().endsWith('.exe') ? value : value + '.exe', env, platform);
}

function pickShell(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
  const requested = env.PRSM_SHELL?.trim() ? requestedShell(env.PRSM_SHELL.trim(), env, platform) : null;
  if (requested) return requested;
  if (platform === 'win32') {
    return which('pwsh.exe', env, platform) ?? join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  }
  let own = env.SHELL;
  if (!own) {
    try {
      own = userInfo().shell ?? undefined;
    } catch {
      // no entry in /etc/passwd
    }
  }
  if (own && shellKind(own) && existsSync(own)) return own;
  const fallback = platform === 'darwin' ? ['/bin/zsh', '/bin/bash'] : ['/bin/bash', '/usr/bin/bash', '/bin/zsh', '/usr/bin/zsh'];
  return fallback.find((f) => existsSync(f)) ?? '/bin/sh';
}

const shellCache = new Map<string, string>();
const encodedPowerShell = new Map<string, string>();

/** Program, arguments and additional environment for a new shell. */
export function shellLaunch(opts: ShellOptions): ShellLaunch {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const cacheKey = [platform, env.PRSM_SHELL, env.SHELL].join('|');
  let file = shellCache.get(cacheKey);
  if (!file) {
    file = pickShell(env, platform);
    shellCache.set(cacheKey, file);
  }
  const kind = shellKind(file) ?? 'bash';
  const login = opts.login ?? platform === 'darwin';

  if (kind === 'pwsh') {
    let encoded = encodedPowerShell.get(opts.scriptDir);
    if (!encoded) {
      const script = readFileSync(join(opts.scriptDir, 'prsm.ps1'), 'utf8').replace(/^\uFEFF/, '');
      encoded = Buffer.from(script, 'utf16le').toString('base64');
      encodedPowerShell.set(opts.scriptDir, encoded);
    }
    // -Login has to come first and only exists outside Windows
    const args = [...(login && platform !== 'win32' ? ['-Login'] : []), '-NoLogo', '-NoExit', '-EncodedCommand', encoded];
    return { kind, file, args, env: {} };
  }

  if (kind === 'zsh') {
    const extra: Record<string, string> = { ZDOTDIR: join(opts.scriptDir, 'zsh') };
    if (env.ZDOTDIR) extra.PRSM_USER_ZDOTDIR = env.ZDOTDIR;
    return { kind, file, args: login ? ['-i', '-l'] : ['-i'], env: extra };
  }

  // with --rcfile bash reads only this file; it then loads the login files itself
  const rcfile = join(opts.scriptDir, 'bash', 'prsm.bash');
  return {
    kind,
    file,
    args: ['--rcfile', platform === 'win32' ? rcfile.replace(/\\/g, '/') : rcfile, '-i'],
    env: login ? { PRSM_SHELL_LOGIN: '1' } : {},
  };
}
