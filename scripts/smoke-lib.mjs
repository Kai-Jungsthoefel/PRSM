// Shared by the smoke tests: Electron program, keys and shell commands per system.
// The tests run with the shell PRSM starts anyway: PowerShell on Windows, zsh on the Mac, bash on
// Linux. PRSM_SHELL picks another one (e.g. PRSM_SHELL=bash for Git Bash on Windows).
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/** Path to the Electron program (electron.exe, Electron.app/…/Electron or electron) */
export const electronPath = require('electron');

export const isWindows = process.platform === 'win32';
export const isMac = process.platform === 'darwin';

/** Key for app shortcuts: Ctrl or ⌘ */
export const MOD = isMac ? 'Meta' : 'Control';

if (!process.env.PRSM_SHELL && !isWindows) process.env.PRSM_SHELL = isMac ? 'zsh' : 'bash';
const requested = (process.env.PRSM_SHELL ?? '').replace(/\\/g, '/').split('/').pop().toLowerCase().replace(/\.exe$/, '');

/** Shell in the terminals: pwsh, bash or zsh */
export const shellKind = !requested ? 'pwsh' : ['pwsh', 'powershell', 'pwsh-preview'].includes(requested) ? 'pwsh' : requested;
const posix = shellKind !== 'pwsh';

/** Command that prints `${label}-${a + b}`; the output doesn't appear like that in the command itself */
export function sumCommand(label, a, b) {
  return posix ? `echo "${label}-$((${a}+${b}))"` : `Write-Output "${label}-$(${a}+${b})"`;
}

export function sleepCommand(seconds) {
  return posix ? `sleep ${seconds}` : `Start-Sleep -Seconds ${seconds}`;
}

/** Like a server: prints `${label}-2` once it is up and keeps running for `seconds` */
export function serverCommand(label, seconds) {
  return posix ? `echo "${label}-$((1+1))"; sleep ${seconds}` : `Write-Output "${label}-$(1+1)"; Start-Sleep -Seconds ${seconds}`;
}

export const clearCommand = posix ? 'clear' : 'cls';

/** Command that fails without printing anything */
export const failCommand = posix ? 'false' : 'Get-Item ./does-not-exist -ErrorAction SilentlyContinue';

/**
 * Prints “umgebung:NODE_ENV|npm_lifecycle_event|INIT_CWD|n:ende”; n = how often `dir` is in PATH.
 * The output contains no quotes, the command itself does.
 */
export function envCommand(dir) {
  if (!posix) {
    return `Write-Output ("umgebung:" + [string]$env:NODE_ENV + "|" + [string]$env:npm_lifecycle_event + "|" + [string]$env:INIT_CWD + "|" + @($env:Path -split ';' | Where-Object { $_ -eq '${dir}' }).Count + ":ende")`;
  }
  // Git Bash keeps PATH as /c/…
  const inPath = isWindows ? dir.replace(/^([A-Za-z]):/, (_, d) => '/' + d.toLowerCase()).replace(/\\/g, '/') : dir;
  return `echo "umgebung:\${NODE_ENV:-}|\${npm_lifecycle_event:-}|\${INIT_CWD:-}|$(echo "$PATH" | tr ':' '\\n' | grep -cxF '${inPath}'):ende"`;
}

/**
 * Waits until the last written row of the terminal shows a prompt: PowerShell “PS …>”, bash “…$”,
 * zsh “…%”, as root “#”. The terminal is the `index`-th element matching `selector`.
 */
export function waitPrompt(page, selector, { index = 0, timeout = 20000 } = {}) {
  return page.waitForFunction(
    ([sel, i]) => {
      // \s also matches the non-breaking spaces xterm may render
      const rows = [...(document.querySelectorAll(sel)[i]?.querySelectorAll('.xterm-rows > div') ?? [])]
        .map((r) => (r.textContent ?? '').replace(/\s/g, ' ').trimEnd())
        .filter(Boolean);
      return /[>$%#]$/.test(rows.at(-1) ?? '');
    },
    [selector, index],
    { timeout },
  );
}

/**
 * Waits until `text` appears below the separator line of the restored content (“──── …”), i.e. in
 * the live part of the terminal and not in the dimmed content from last time. Whitespace is ignored,
 * so wrapped rows and the redraw after a resize (ConPTY shifts the input line) don't matter.
 */
export function waitBelowRestored(page, selector, text, { index = 0, timeout = 20000 } = {}) {
  return page.waitForFunction(
    ([sel, i, t]) => {
      const rows = [...(document.querySelectorAll(sel)[i]?.querySelectorAll('.xterm-rows > div') ?? [])].map((r) => r.textContent ?? '');
      const separator = rows.findLastIndex((r) => r.includes('────'));
      const live = rows.slice(separator + 1).join('').replace(/\s/g, '');
      return live.includes(t.replace(/\s/g, ''));
    },
    [selector, index, text],
    { timeout },
  );
}

/** Path of a pasted image file in the terminal text */
export const PASTED_IMAGE = /(?:[A-Za-z]:\\|\/)[^"\s]*?prsm-images[\w-]*[\\/]image-[\d_-]+\.png/;

/**
 * Command line that runs PRSM's own `prsm` with these arguments in the terminal's shell. Each
 * argument in single quotes where needed: literal in PowerShell and in bash/zsh alike.
 */
export function prsmCommand(args) {
  const quote = (a) => (/^[\w./:=-]+$/.test(a) ? a : `'${posix ? a.replace(/'/g, "'\\''") : a.replace(/'/g, "''")}'`);
  return ['prsm', ...args].map((a, i) => (i ? quote(String(a)) : a)).join(' ');
}

/** Command that rings the terminal bell */
export const bellCommand = posix ? "printf '\\a'" : 'Write-Host -NoNewline ([char]7)';

/** Defines a shell function `name` that runs `command` (e.g. to pose as an agent called claude) */
export function functionCommand(name, command) {
  return posix ? `${name}() { ${command}; }` : `function ${name} { ${command} }`;
}
