// Checks the shell integration (src/main/shells.ts, resources/shell) without Electron: starts every
// installed shell through node-pty with a home folder of its own and checks the OSC 7777 messages
// (folder, input line, command run, success), the content from last time and whether the user's
// startup files are loaded.
//   Windows: PowerShell and, if installed, Git's bash
//   macOS/Linux: bash, zsh and pwsh, as far as installed, each as a login and a normal shell
//   node scripts/check-shells.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const pty = require('node-pty');
const isWindows = process.platform === 'win32';

// build shells.ts (like check-md.mjs builds markdown.ts)
mkdirSync(join(root, 'out'), { recursive: true });
const out = mkdtempSync(join(root, 'out', 'check-shells-'));
await build({
  logLevel: 'silent',
  configFile: false,
  build: { ssr: true, outDir: out, lib: { entry: join(root, 'src/main/shells.ts'), formats: ['es'], fileName: 'shells' } },
});
const built = readdirSync(out).find((f) => /^shells\.(m?js)$/.test(f));
const { shellLaunch } = await import(pathToFileURL(join(out, built)).href);
rmSync(out, { recursive: true, force: true });

const scriptDir = join(root, 'resources', 'shell');
let failed = false;
const check = (ok, label) => {
  console.log((ok ? 'OK    ' : 'FAIL  ') + ' ' + label);
  if (!ok) failed = true;
};

/** Is the program installed? (without a shell) */
function found(name) {
  try {
    execFileSync(isWindows ? 'where.exe' : 'which', [name], { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- home folder with startup files
const work = mkdtempSync(join(tmpdir(), 'prsm-shells-'));
const home = join(work, 'home');
const zdot = join(work, 'zdot');
mkdirSync(home);
mkdirSync(zdot);
const homeFiles = {
  // ends with ; – PRSM must not break PROMPT_COMMAND because of that
  '.bashrc': "PS1='rc$ '\nPROMPT_COMMAND='history -a;'\nexport PRSM_TEST_RC=bashrc\n",
  '.bash_profile': '. ~/.bashrc\nexport PRSM_TEST_LOGIN=profile\n',
  '.zshenv': 'export PRSM_TEST_ENV=zshenv\n',
  '.zprofile': 'export PRSM_TEST_LOGIN=profile\n',
  // a prompt theme that sets PS1 anew for every prompt
  '.zshrc': "export PRSM_TEST_RC=zshrc\nautoload -Uz add-zsh-hook\n__theme() { PS1='dyn%# ' }\nadd-zsh-hook precmd __theme\n",
  '.zlogin': 'export PRSM_TEST_ZLOGIN=zlogin\n',
};
for (const [name, text] of Object.entries(homeFiles)) writeFileSync(join(home, name), text);
// second variant: zsh files in a ZDOTDIR of their own
writeFileSync(join(zdot, '.zshrc'), 'export PRSM_TEST_RC=zdotdir\n');

// ---------------------------------------------------------------- run through one shell

const OSC = /\x1b\]7777;([a-z]+);([^\x07]*)\x07/g;
const decode = (b64) => Buffer.from(b64, 'base64').toString('utf8');
// via realpath: on Windows the temp folder often contains a short name (C:\Users\ABCDEF~1), on the Mac a link (/var → /private/var)
const sameDir = (a, b) => {
  const n = (p) => {
    try {
      return realpathSync.native(resolve(p));
    } catch {
      return resolve(p).replace(/[\\/]+$/, '');
    }
  };
  return isWindows ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
};

async function runShell(label, { env: extraEnv = {}, login, kind }) {
  const env = { ...process.env, HOME: home, ...extraEnv };
  delete env.PROMPT_COMMAND;
  delete env.ZDOTDIR;
  Object.assign(env, extraEnv);
  const launch = shellLaunch({ scriptDir, env, login });
  if (launch.kind !== kind) {
    check(false, `${label}: expected ${kind}, started ${launch.kind} (${launch.file})`);
    return;
  }
  const cwd = mkdtempSync(join(work, 'cwd-'));
  mkdirSync(join(cwd, 'subfolder'));
  const restore = join(work, `restore-${Math.random().toString(36).slice(2)}.txt`);
  writeFileSync(restore, 'old-content-123');
  const term = pty.spawn(launch.file, launch.args, {
    name: 'xterm-256color',
    cols: 200,
    rows: 50,
    cwd,
    env: { ...env, ...launch.env, PRSM_RESTORE_FILE: restore },
    useConpty: isWindows,
  });
  let data = '';
  let exitCode = null;
  term.onData((d) => {
    data += d;
    // A real terminal answers cursor position queries (ESC[6n); PSReadLine on macOS and Linux waits for
    // the answer and would otherwise read the typed keys as one. On Windows ConPTY answers itself.
    if (!isWindows) for (const _ of d.matchAll(/\x1b\[6n/g)) term.write('\x1b[1;1R');
  });
  term.onExit((e) => (exitCode = e.exitCode));
  const messages = () => [...data.matchAll(OSC)].map((m) => ({ kind: m[1], text: decode(m[2]), at: m.index }));
  const inputs = () => messages().filter((m) => m.kind === 'input').length;
  const wait = async (pred, ms = 20000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (pred()) return true;
      if (exitCode !== null) return false;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  };
  /** Type a line, wait for the next prompt and return the messages since then */
  const type = async (line) => {
    const before = messages().length;
    const n = inputs();
    term.write(line + '\r');
    const ok = await wait(() => inputs() > n);
    return { ok, msgs: messages().slice(before) };
  };
  const posix = kind !== 'pwsh';

  try {
    const started = await wait(() => inputs() > 0);
    check(started, `${label}: prompt with the input line marker`);
    if (!started) {
      console.log('       output: ' + JSON.stringify(data.slice(-600)));
      return;
    }
    const first = messages();
    const firstInput = first.find((m) => m.kind === 'input');
    check(data.slice(0, firstInput.at).includes('old-content-123') && !existsSync(restore), `${label}: prints the content from last time and deletes the file`);
    const prompt = first.find((m) => m.kind === 'prompt');
    check(!!prompt && sameDir(prompt.text, cwd), `${label}: reports the folder: ${prompt?.text}`);

    const echo = posix ? 'echo "prsm-$((20+22))"' : 'Write-Output "prsm-$(20+22)"';
    let r = await type(echo);
    const run = r.msgs.find((m) => m.kind === 'run');
    const cmd = r.msgs.find((m) => m.kind === 'cmd');
    // ConPTY passes OSC messages on at once but paints the text a frame later
    check(r.ok && (await wait(() => data.includes('prsm-42'), 3000)), `${label}: command runs`);
    // bash 3.2 (macOS) has no PS0 and doesn't report the input line
    const oldBash = kind === 'bash' && /^3\./.test(execFileSync(launch.file, ['-c', 'echo $BASH_VERSION'], { encoding: 'utf8' }).trim());
    if (!oldBash) check(run?.text === echo, `${label}: reports the input line on Enter: ${JSON.stringify(run?.text)}`);
    check(cmd?.text === '1\n' + echo, `${label}: reports the command as successful: ${JSON.stringify(cmd?.text)}`);

    const failing = posix ? 'false' : 'Get-Item ./does-not-exist -ErrorAction SilentlyContinue';
    r = await type(failing);
    const failedCmd = r.msgs.find((m) => m.kind === 'cmd');
    check(failedCmd?.text === '0\n' + failing, `${label}: reports a failure: ${JSON.stringify(failedCmd?.text)}`);

    r = await type('');
    check(r.ok && !r.msgs.some((m) => m.kind === 'cmd'), `${label}: empty Enter reports no command`);
    // exactly one marker per prompt (zsh appends it at every prompt)
    r = await type('');
    check(r.msgs.filter((m) => m.kind === 'input').length === 1, `${label}: marker not doubled`);

    r = await type('cd subfolder');
    const moved = r.msgs.filter((m) => m.kind === 'prompt').at(-1);
    check(!!moved && sameDir(moved.text, join(cwd, 'subfolder')), `${label}: reports the new folder: ${moved?.text}`);

    if (posix) {
      r = await type('echo "env:${PRSM_TEST_RC:-}|${PRSM_TEST_LOGIN:-}|${PRSM_TEST_ENV:-}|${PRSM_TEST_ZLOGIN:-}|${ZDOTDIR-unset}|${PRSM_RESTORE_FILE-unset}|${PRSM_SHELL_LOGIN-unset}|${HISTFILE:-}:end"');
      const line = /env:([^\r\n]*?):end/.exec(data.slice(data.lastIndexOf('env:') - 4))?.[1] ?? '';
      const [rc, loginFile, zshenv, zlogin, zdotdir, restoreVar, loginVar, histfile] = line.split('|');
      const userZdot = extraEnv.ZDOTDIR;
      const wantRc = kind === 'zsh' && userZdot ? 'zdotdir' : kind === 'zsh' ? 'zshrc' : 'bashrc';
      check(rc === wantRc, `${label}: loads the user's ${kind === 'zsh' ? '.zshrc' : '.bashrc'}: ${rc}`);
      check(loginFile === (login ? 'profile' : ''), `${label}: login files ${login ? 'loaded' : 'not loaded'}: ${loginFile}`);
      if (kind === 'zsh' && !userZdot) check(zshenv === 'zshenv' && zlogin === (login ? 'zlogin' : ''), `${label}: .zshenv and .zlogin as expected: ${zshenv}|${zlogin}`);
      if (kind === 'zsh') check(zdotdir === (userZdot ?? 'unset'), `${label}: ZDOTDIR as before: ${zdotdir}`);
      if (kind === 'zsh') check(!histfile || !histfile.startsWith(scriptDir), `${label}: history not in PRSM's folder: ${histfile}`);
      check(restoreVar === 'unset' && loginVar === 'unset', `${label}: PRSM's helper variables removed`);
    } else {
      r = await type('Write-Output "env:$($env:PRSM_RESTORE_FILE):end"');
      // ConPTY paints the text a frame after the prompt's message (see "command runs")
      const removed = await wait(() => /env::end/.test(data), 3000);
      check(removed, `${label}: PRSM_RESTORE_FILE removed` + (removed ? '' : ': ' + JSON.stringify(/env:[^\r\n]*?:end/.exec(data.slice(data.lastIndexOf('env:') - 4))?.[0])));
    }

    term.write('exit\r');
    await wait(() => exitCode !== null, 10000);
    check(exitCode === 0, `${label}: exit ends the shell with 0 (${exitCode})`);
  } finally {
    if (exitCode === null) term.kill();
  }
}

// ---------------------------------------------------------------- which shells

const runs = [];
if (isWindows) {
  runs.push(['PowerShell', { kind: 'pwsh' }]);
  if (found('git.exe')) {
    runs.push(['Git Bash', { kind: 'bash', env: { PRSM_SHELL: 'bash' } }]);
    // this is how bash starts on the Mac
    runs.push(['Git Bash (login)', { kind: 'bash', env: { PRSM_SHELL: 'bash' }, login: true }]);
  } else console.log('—      Git Bash not found, skipped');
} else {
  for (const shell of ['bash', 'zsh']) {
    if (!found(shell)) {
      console.log(`—      ${shell} not found, skipped`);
      continue;
    }
    runs.push([shell, { kind: shell, env: { PRSM_SHELL: shell }, login: false }]);
    runs.push([`${shell} (login)`, { kind: shell, env: { PRSM_SHELL: shell }, login: true }]);
  }
  if (found('zsh')) runs.push(['zsh (own ZDOTDIR)', { kind: 'zsh', env: { PRSM_SHELL: 'zsh', ZDOTDIR: zdot }, login: false }]);
  if (found('pwsh')) runs.push(['pwsh', { kind: 'pwsh', env: { PRSM_SHELL: 'pwsh' }, login: false }]);
}

for (const [label, opts] of runs) {
  try {
    await runShell(label, opts);
  } catch (e) {
    check(false, `${label}: ${e.message}`);
  }
}

try {
  rmSync(work, { recursive: true, force: true });
} catch {
  // Windows sometimes still holds on to files
}
process.exit(failed ? 1 : 0);
