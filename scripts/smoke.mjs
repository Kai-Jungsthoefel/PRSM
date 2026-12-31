// Rauchtest: startet die gebaute App mit einem Testprojekt, tippt im Terminal,
// teilt Kacheln, öffnet Markdown, Git und die Suche und legt Screenshots ab.
//   npm run build && node scripts/smoke.mjs [ausgabeordner]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import {
  bellCommand,
  electronPath,
  envCommand,
  failCommand,
  functionCommand,
  MOD,
  PASTED_IMAGE,
  prsmCommand,
  serverCommand,
  sumCommand,
  waitPrompt,
} from './smoke-lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(process.argv[2] ?? join(root, 'out', 'smoke'));
mkdirSync(outDir, { recursive: true });

// ---------------------------------------------------------------- Testprojekt mit Git-Geschichte
const work = mkdtempSync(join(tmpdir(), 'prsm-smoke-'));
const project = join(work, 'Beispielprojekt');
mkdirSync(join(project, 'docs'), { recursive: true });
const write = (file, text) => writeFileSync(join(project, file), text);
const git = (...args) => execFileSync('git', args, { cwd: project, stdio: 'pipe' });

write('package.json', JSON.stringify({ name: 'beispiel', scripts: { dev: 'echo dev-server', test: 'echo tests' } }, null, 2));
write(
  'docs/plan.md',
  [
    '# Plan',
    '',
    'Ein **kurzer** Absatz mit `code` und einem [Link](https://example.com).',
    '',
    '<!-- @ai: Diesen Abschnitt bitte ausformulieren -->',
    '',
    '## Aufgaben',
    '',
    '- [x] Terminal',
    '- [ ] Kommentare',
    '',
    '| Spalte | Wert |',
    '| --- | --- |',
    '| a | 1 |',
    '',
  ].join('\n'),
);
write('docs/alt.md', '# Alt\n');
// verschiedene Dateitypen für die Symbole im Dateibaum
mkdirSync(join(project, 'src'));
mkdirSync(join(project, 'scripts'));
for (const [file, text] of Object.entries({
  'README.md': '# Beispiel\n',
  'CLAUDE.md': '# Hinweise\n',
  '.gitignore': 'node_modules/\n',
  'tsconfig.json': '{}\n',
  'daten.csv': 'a;b\n',
  'logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>\n',
  'src/app.ts': 'export {};\n',
  'src/App.tsx': 'export {};\n',
  'src/style.css': 'body {}\n',
  'src/index.html': '<!doctype html>\n',
  'scripts/build.ps1': 'Write-Output build\n',
})) write(file, text);
git('init', '-q', '-b', 'main');
git('config', 'user.name', 'Testperson');
git('config', 'user.email', 'test@example.invalid');
git('add', '.');
git('commit', '-q', '-m', 'Erster Stand');
git('checkout', '-q', '-b', 'feature/suche');
write('suche.txt', 'Suche v1\n');
git('add', '.');
git('commit', '-q', '-m', 'Suche eingebaut');
write('suche.txt', 'Suche v2\n');
git('commit', '-q', '-am', 'Suche verbessert');
git('checkout', '-q', 'main');
write('notizen.md', '# Notizen\n');
git('add', '.');
git('commit', '-q', '-m', 'Notizen ergänzt');
git('merge', '-q', '--no-ff', 'feature/suche', '-m', 'Suche zusammengeführt');
git('tag', 'v0.1');
git('checkout', '-q', '-b', 'experiment');
write('experiment.txt', 'x\n');
git('add', '.');
git('commit', '-q', '-m', 'Experiment angefangen');
git('checkout', '-q', 'main');
write('neu.txt', 'hallo\n');
rmSync(join(project, 'docs', 'alt.md'));

// Turns on mouse tracking like Claude Code, prints a link (OSC 8) and shows every input it gets; q quits
const mouseEcho = join(work, 'mouse-echo.mjs');
writeFileSync(
  mouseEcho,
  String.raw`process.stdin.setRawMode(true);
process.stdout.write('\x1b[?1000h\x1b[?1006h\x1b[?2004h\x1b]8;;https://example.invalid/osc8\x1b\\Open-the-page\x1b]8;;\x1b\\\r\nmouse-ready\r\n');
process.stdin.on('data', (d) => {
  const s = d.toString();
  process.stdout.write('got ' + JSON.stringify(s).replace(/\\u001b/g, 'ESC') + '\r\n');
  if (s === 'q') {
    process.stdout.write('\x1b[?1000l\x1b[?1006l\x1b[?2004l');
    process.exit(0);
  }
});
`,
);

// Talks to PRSM's MCP server like an agent would: lists the tools, calls terminal_list and takes a
// screenshot of the page in argv[2]. Prints "mcp-probe:<number of tools>:list-ok:image-ok:end".
const mcpProbe = join(work, 'mcp-probe.mjs');
writeFileSync(
  mcpProbe,
  `import { spawn } from 'node:child_process';
const child = spawn(process.execPath, [process.env.PRSM_CLI, 'mcp'], { stdio: ['pipe', 'pipe', 'inherit'] });
const answers = new Map();
let buf = '';
child.stdout.on('data', (d) => {
  buf += d;
  for (let i; (i = buf.indexOf('\\n')) >= 0; buf = buf.slice(i + 1)) {
    const m = JSON.parse(buf.slice(0, i));
    answers.set(m.id, m);
  }
});
const send = (m) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'probe', version: '1' } } });
send({ method: 'notifications/initialized' });
send({ id: 2, method: 'tools/list' });
send({ id: 3, method: 'tools/call', params: { name: 'terminal_list', arguments: {} } });
send({ id: 4, method: 'tools/call', params: { name: 'view_screenshot', arguments: { target: process.argv[2], width: 400, height: 300 } } });
for (let i = 0; i < 300 && answers.size < 4; i++) await new Promise((r) => setTimeout(r, 50));
child.stdin.end();
const tools = answers.get(2)?.result?.tools?.length ?? 0;
const list = answers.get(3)?.result?.content?.[0]?.text ?? '';
const image = answers.get(4)?.result?.content?.[0];
const imageOk = image?.type === 'image' && image.mimeType === 'image/png' && image.data.length > 100;
console.log('mcp-probe:' + tools + ':' + (list.includes('(you)') ? 'list-ok' : 'list-missing') + ':' + (imageOk ? 'image-ok' : 'image-missing') + ':end');
`,
);

// Poses as an agent: animates a status line for 5 seconds like an agent at work, then falls quiet
const fakeAgent = join(work, 'fake-agent.mjs');
writeFileSync(
  fakeAgent,
  `const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);
let i = 0;
const timer = setInterval(() => process.stdout.write(CR + '|/-'[i++ % 3] + ' Working ' + i), 100);
setTimeout(() => {
  clearInterval(timer);
  process.stdout.write(CR + LF + 'Done. Anything else?' + LF);
  setTimeout(() => process.exit(0), 30000);
}, 5000);
`,
);

// ---------------------------------------------------------------- App starten
// So, als wäre PRSM mit `npm start` gestartet: Diese Spuren dürfen in den Terminals nicht ankommen
const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
const npmBin = join(root, 'node_modules', '.bin');
const npmStartEnv = { NODE_ENV: 'production', npm_lifecycle_event: 'start', INIT_CWD: root, [pathKey]: npmBin + delimiter + process.env[pathKey] };
const userData = join(work, 'userdata');
const app = await electron.launch({
  executablePath: electronPath,
  args: [root, project],
  env: { ...process.env, ...npmStartEnv, PRSM_USER_DATA: userData },
});

let failed = false;
const check = (ok, label) => {
  console.log((ok ? 'OK    ' : 'FEHLER') + ' ' + label);
  if (!ok) failed = true;
};

const visiblePage = '.tab-page[style*="flex"]';

// Einige Prüfungen benutzen die echte Zwischenablage: vorher sichern (Text oder Bild), danach wiederherstellen.
const saveClipboard = () =>
  app.evaluate(async ({ clipboard }) => {
    const text = await clipboard.readText();
    let png = null;
    if (!text && (await clipboard.has('image/png'))) {
      const item = (await clipboard.read()).find((i) => i.types.includes('image/png'));
      if (item) png = Buffer.from(await (await item.getType('image/png')).arrayBuffer()).toString('base64');
    }
    return { text, png };
  });
const restoreClipboard = (saved) =>
  app.evaluate(async ({ clipboard, ClipboardItem }, s) => {
    if (s.text) await clipboard.writeText(s.text);
    else if (s.png) {
      const blob = new Blob([Buffer.from(s.png, 'base64')], { type: 'image/png' });
      await clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    } else clipboard.clear();
  }, saved);
/** Klickt einen Kopierknopf und gibt zurück, was in der Zwischenablage landet (wartet auf `expected`). */
const copiedBy = async (locator, expected) => {
  const saved = await saveClipboard();
  try {
    await locator.click();
    let text = '';
    for (let i = 0; i < 20 && !text.includes(expected); i++) {
      await new Promise((r) => setTimeout(r, 100));
      text = await app.evaluate(({ clipboard }) => clipboard.readText());
    }
    return text;
  } finally {
    await restoreClipboard(saved);
  }
};

try {
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // the test page in a web view misses a file on purpose: its 404 is the page's problem, not PRSM's
  page.on('console', (m) => m.type() === 'error' && !m.location().url?.startsWith('prsm-view:') && errors.push(m.text()));

  const visibleText = () => page.evaluate((sel) => document.querySelector(sel)?.textContent ?? '', visiblePage);
  const waitVisibleText = (text, timeout = 15000) =>
    page.waitForFunction(([sel, t]) => document.querySelector(sel)?.textContent?.includes(t), [visiblePage, text], { timeout });

  await page.waitForSelector('.xterm-rows', { timeout: 15000 });
  await waitPrompt(page, visiblePage);
  check(true, 'Terminal shows the prompt');

  await page.click('.terminal-pane');

  // Das Terminal erbt nichts von `npm start`: kein NODE_ENV (sonst lässt npm install die devDependencies weg),
  // keine npm-Variablen, kein node_modules\.bin von PRSM im PATH.
  // Vor dem hallo-Befehl: Der Verlauf muss mit dem hallo-Befehl oben stehen, die folgenden Schritte merken ihn sich.
  await page.keyboard.type(envCommand(npmBin));
  await page.keyboard.press('Enter');
  // die Ausgabezeile, nicht der eingetippte Befehl (dort folgt auf „umgebung:“ ein Anführungszeichen)
  const envLine = await page
    .waitForFunction((sel) => /umgebung:([^"]*?):ende/.exec(document.querySelector(sel)?.textContent ?? '')?.[1] ?? null, visiblePage, { timeout: 10000 })
    .then((h) => h.jsonValue())
    .catch(() => null);
  check(envLine === '|||0', 'Terminal erbt nichts von npm start (NODE_ENV|npm_lifecycle_event|INIT_CWD|PATH): ' + JSON.stringify(envLine));

  await page.keyboard.type(sumCommand('hallo-prsm', 1, 1));
  await page.keyboard.press('Enter');
  await waitVisibleText('hallo-prsm-2', 10000);
  check(true, 'Befehl läuft im Terminal');

  // Bild in der Zwischenablage (z. B. Snipping Tool): Strg+V fügt den Pfad einer PNG-Datei ein.
  const clipboardBeforePaste = await saveClipboard();
  try {
    await app.evaluate(async ({ clipboard, ClipboardItem, nativeImage }) => {
      const png = nativeImage.createFromBitmap(Buffer.alloc(8 * 8 * 4, 200), { width: 8, height: 8 }).toPNG();
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
    });
    await page.keyboard.press(`${MOD}+V`);
    await waitVisibleText('.png', 5000).catch(() => {});
    const pasted = (await visibleText()).match(PASTED_IMAGE)?.[0];
    check(!!pasted && existsSync(pasted), 'Bild aus der Zwischenablage als Pfad eingefügt: ' + pasted);
    await page.keyboard.press('Escape');
  } finally {
    await restoreClipboard(clipboardBeforePaste);
  }

  await page.waitForSelector('.cmd.history', { timeout: 8000 }).catch(() => {});
  const history = await page.locator('.cmd.history .cmd-line').allTextContents();
  check(history.some((h) => h.includes('hallo-prsm')), 'Befehl erscheint im Verlauf: ' + JSON.stringify(history));
  const scripts = await page.locator('.cmd .cmd-name').allTextContents();
  check(scripts.includes('dev') && scripts.includes('test'), 'package.json-Skripte erkannt');

  // Befehl merken über ☆ und in eigenem Tab starten
  await page.locator('.cmd.history').first().hover();
  await page.locator('.cmd.history .icon-btn.ghost').first().click();
  await page.fill('.dialog input', 'Begrüßung');
  await page.click('.dialog button[type=submit]');
  await page.waitForSelector('.cmd.saved', { timeout: 5000 });
  check((await page.locator('.cmd.saved .cmd-name').first().textContent()) === 'Begrüßung', 'Befehl gemerkt');
  await page.locator('.cmd.saved .cmd-run').first().click();
  await page.waitForFunction(() => document.querySelectorAll('.tab').length === 2, null, { timeout: 5000 });
  await waitVisibleText('hallo-prsm-2');
  check((await page.locator('.tab.active .tab-title').textContent()) === 'Begrüßung', 'Gemerkter Befehl läuft in eigenem Tab');

  // Tab per Doppelklick umbenennen
  await page.dblclick('.tab.active .tab-title');
  await page.fill('.tab .inline-rename', 'Server');
  await page.keyboard.press('Enter');
  const renamed = await page
    .waitForFunction(() => document.querySelector('.tab.active .tab-title')?.textContent === 'Server', null, { timeout: 3000 })
    .then(() => true, () => false);
  check(
    renamed,
    'Tab umbenannt' +
      (renamed
        ? ''
        : ': ' +
          JSON.stringify(
            await page.evaluate(() => ({
              title: document.querySelector('.tab.active .tab-title')?.textContent,
              input: document.querySelector('.tab .inline-rename')?.value ?? null,
              focus: document.activeElement?.className,
            })),
          )),
  );

  // Kontextmenü erscheint an der Mausposition
  const tabBox = await page.locator('.tab.active').boundingBox();
  await page.mouse.click(tabBox.x + 20, tabBox.y + 10, { button: 'right' });
  await page.waitForSelector('.menu');
  await page.waitForTimeout(50);
  const menuBox = await page.locator('.menu').boundingBox();
  const menuAtMouse = Math.abs(menuBox.x - (tabBox.x + 20)) < 4 && Math.abs(menuBox.y - (tabBox.y + 10)) < 4;
  check(
    menuAtMouse,
    'Kontextmenü an der Mausposition' +
      (menuAtMouse ? '' : `: mouse ${tabBox.x + 20},${tabBox.y + 10}, menu ${menuBox.x},${menuBox.y} ${menuBox.width}x${menuBox.height}, window ${await page.evaluate(() => `${innerWidth}x${innerHeight}`)}`),
  );
  await page.keyboard.press('Escape');

  // Rechts daneben teilen
  await page.click('.tabbar-actions .pane-btn >> nth=0');
  await page.waitForFunction((sel) => document.querySelectorAll(`${sel} .pane`).length === 2, visiblePage, { timeout: 5000 });
  await waitPrompt(page, `${visiblePage} .pane.focused`);
  await page.keyboard.type(sumCommand('split', 2, 3));
  await page.keyboard.press('Enter');
  await waitVisibleText('split-5');
  check(true, 'Geteilt: zweites Terminal rechts daneben läuft');

  // Right-click pastes once, also while a program tracks the mouse. The click itself must not reach
  // the program: Claude Code pastes on right-click by itself, and the text would appear twice.
  await page.keyboard.type(`node "${mouseEcho.replace(/\\/g, '/')}"`);
  await page.keyboard.press('Enter');
  await waitVisibleText('mouse-ready');
  const clipboardBeforeRightClick = await saveClipboard();
  try {
    await app.evaluate(({ clipboard }) => clipboard.writeText('right-click-paste'));
    const screen = await page.locator(`${visiblePage} .pane.focused .xterm-screen`).boundingBox();
    await page.mouse.click(screen.x + screen.width / 2, screen.y + screen.height / 2, { button: 'right' });
    await waitVisibleText('right-click-paste', 5000).catch(() => {});
    await page.waitForTimeout(300);
    const paneText = (await page.locator(`${visiblePage} .pane.focused .xterm-rows`).textContent()) ?? '';
    check(
      paneText.split('right-click-paste').length === 2 && !paneText.includes('ESC[<2;'),
      'Right-click pastes once while a program tracks the mouse: ' + JSON.stringify(paneText.match(/got\s"[^"]*"/g)),
    );
  } finally {
    await restoreClipboard(clipboardBeforeRightClick);
  }

  // A link the program marks as such (OSC 8, like Claude Code does) opens in the browser at the first
  // click, without a question. The test only notes the address instead of opening a browser.
  await app.evaluate(({ shell }) => {
    globalThis.prsmTestOpened = [];
    globalThis.prsmTestOpenExternal = shell.openExternal;
    shell.openExternal = async (url) => void globalThis.prsmTestOpened.push(url);
  });
  const dialogs = [];
  const onDialog = (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  };
  page.on('dialog', onDialog);
  const linkBox = await page.locator(`${visiblePage} .pane.focused .xterm-rows span`, { hasText: 'Open-the-page' }).last().boundingBox();
  const [linkX, linkY] = [linkBox.x + linkBox.width / 2, linkBox.y + linkBox.height / 2];
  await page.mouse.move(linkX - 3, linkY);
  await page.mouse.move(linkX, linkY);
  const linkTitle = await page
    .waitForFunction((sel) => document.querySelector(`${sel} .pane.focused .xterm-host`)?.title, visiblePage, { timeout: 3000 })
    .then((h) => h.jsonValue())
    .catch(() => '');
  await page.mouse.click(linkX, linkY);
  let opened = [];
  for (let i = 0; i < 20 && !opened.length && !dialogs.length; i++) {
    await page.waitForTimeout(100);
    opened = await app.evaluate(() => globalThis.prsmTestOpened);
  }
  check(
    dialogs.length === 0 && opened.join() === 'https://example.invalid/osc8',
    'A click on a link in the terminal opens the browser, without a question: ' + JSON.stringify({ opened, dialogs }),
  );
  check(linkTitle === 'https://example.invalid/osc8', 'Hovering over the link shows where it leads: ' + JSON.stringify(linkTitle));
  page.off('dialog', onDialog);
  await app.evaluate(({ shell }) => {
    shell.openExternal = globalThis.prsmTestOpenExternal;
  });

  await page.keyboard.press('q');
  await waitPrompt(page, `${visiblePage} .pane.focused`);

  // A command that keeps running (a server, say) is in the history right away. Stopping it with
  // Ctrl+C is no failure, a command that really fails still is one.
  const historyState = (command) =>
    page.evaluate((c) => {
      const row = [...document.querySelectorAll('.cmd.history')].find((r) => r.querySelector('.cmd-line')?.textContent === c);
      return row ? (row.classList.contains('failed') ? 'failed' : 'ok') : 'missing';
    }, command);
  // 15 seconds: if Ctrl+C doesn't stop it, it ends by itself and the test doesn't hang
  const server = serverCommand('server', 15);
  await page.keyboard.type(server);
  await page.keyboard.press('Enter');
  await waitVisibleText('server-2');
  const listedWhileRunning = await page
    .waitForFunction((c) => [...document.querySelectorAll('.cmd.history .cmd-line')].some((e) => e.textContent === c), server, { timeout: 5000 })
    .then(
      () => true,
      () => false,
    );
  check(listedWhileRunning, 'Running command is in the history right away');
  // the waiting part starts right after the output; Ctrl+C has to reach it (Git Bash is slow there)
  await page.waitForTimeout(500);
  const stopAt = Date.now();
  await page.keyboard.press('Control+C');
  await waitPrompt(page, `${visiblePage} .pane.focused`);
  const stoppedAfter = Date.now() - stopAt;
  await page.keyboard.type(failCommand);
  await page.keyboard.press('Enter');
  // its result arrives after the one of the stopped command
  await page
    .waitForFunction(
      (c) => [...document.querySelectorAll('.cmd.history.failed .cmd-line')].some((e) => e.textContent === c),
      failCommand,
      { timeout: 8000 },
    )
    .catch(() => {});
  const results = { stopped: await historyState(server), failing: await historyState(failCommand), stoppedAfter };
  check(
    stoppedAfter < 5000 && results.stopped === 'ok' && results.failing === 'failed',
    'Ctrl+C is no failure, a failing command is one: ' + JSON.stringify(results),
  );

  // Kachel umbenennen
  await page.dblclick(`${visiblePage} .pane.focused .pane-title`);
  await page.fill('.pane-header .inline-rename', 'Logs');
  await page.keyboard.press('Enter');
  check((await page.locator(`${visiblePage} .pane.focused .pane-title`).textContent()) === 'Logs', 'Kachel umbenannt');

  // Ersten Tab per Ziehen unten an die fokussierte Kachel andocken
  const source = page.locator('.tab').first();
  const target = page.locator(`${visiblePage} .pane.focused`);
  const sb = await source.boundingBox();
  const tb = await target.boundingBox();
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await page.mouse.down();
  await page.mouse.move(sb.x + sb.width / 2 + 20, sb.y + sb.height / 2 + 20, { steps: 5 });
  await page.waitForTimeout(100);
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height - 30, { steps: 12 });
  await page.waitForTimeout(150);
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height - 25, { steps: 2 });
  await page.mouse.up();
  await page.waitForFunction((sel) => document.querySelectorAll(`${sel} .pane`).length === 3, visiblePage, { timeout: 5000 }).catch(() => {});
  check((await page.locator(`${visiblePage} .pane`).count()) === 3 && (await page.locator('.tab').count()) === 1, 'Tab per Ziehen angedockt (3 Kacheln in einem Tab)');
  await page.screenshot({ path: join(outDir, '1-kacheln.png') });

  // Dateien + Markdown
  await page.click('.rail-btn:has-text("Files")');
  await page.click('.tree-row:has-text("docs")');
  await page.click('.tree-row:has-text("plan.md")');
  await page.waitForSelector('.markdown h1', { timeout: 5000 });
  const indent = await page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('.tree-row')].map((r) => [r.querySelector('.tree-name')?.textContent, parseInt(getComputedStyle(r).paddingLeft)]),
    ),
  );
  check(indent['plan.md'] > indent['docs'], 'Dateibaum eingerückt: ' + JSON.stringify(indent));
  check((await page.locator('.md-comment').count()) === 1, 'Markdown gerendert, KI-Kommentar erkannt');
  await page.locator('.markdown strong').first().dblclick();
  await page.waitForSelector('.comment-fab', { timeout: 3000 });
  await page.click('.comment-fab');
  await page.fill('.dialog textarea', 'Genauer erklären');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('.md-comment').length === 2, null, { timeout: 5000 });
  check(true, 'Kommentar per Markierung eingefügt');
  await page.screenshot({ path: join(outDir, '2-markdown.png') });

  // Kopierknopf: der Prompt für die Kommentare landet in der Zwischenablage
  const copyButton = page.locator('.copy-prompt');
  check((await copyButton.textContent())?.includes('2 comments') ?? false, 'Kopierknopf zählt die Kommentare');
  const commentsPrompt = await copiedBy(copyButton, 'Please work through');
  check(commentsPrompt.includes('<!-- @ai … -->') && commentsPrompt.includes(join('docs', 'plan.md')), 'Prompt für Kommentare kopiert: ' + commentsPrompt);

  // Nicht committete Änderungen im Dateibaum: Buchstabe an Dateien, Punkt am Ordner, Gelöschtes durchgestrichen
  const treeGit = () =>
    page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll('.tree-row')].map((r) => [
          r.querySelector('.tree-name')?.textContent,
          (r.classList.contains('ghost') ? '~' : '') + (r.querySelector('.tree-git, .tree-git-dot')?.textContent?.trim() ?? ''),
        ]),
      ),
    );
  await page
    .waitForFunction(() => [...document.querySelectorAll('.tree-row')].some((r) => r.textContent?.includes('plan.md') && r.querySelector('.tree-git')), null, { timeout: 8000 })
    .catch(() => {});
  const marks = await treeGit();
  check(
    marks['plan.md'] === 'M' && marks['neu.txt'] === 'N' && marks['alt.md'] === '~D' && marks['docs'] === '●' && marks['package.json'] === '',
    'Änderungen im Dateibaum markiert: ' + JSON.stringify(marks),
  );
  // Eine Datei, die ein Agent anlegt, taucht ohne Neuladen auf
  write('agent.txt', 'vom Agenten\n');
  const appeared = await page
    .waitForFunction(() => [...document.querySelectorAll('.tree-row')].some((r) => r.textContent?.includes('agent.txt') && r.querySelector('.tree-git')?.textContent === 'N'), null, {
      timeout: 10000,
    })
    .then(
      () => true,
      () => false,
    );
  check(appeared, 'Neue Datei erscheint von selbst im Dateibaum');

  // Farbige Symbole je Dateityp, Ordner offen oder zu
  await page.click('.tree-row:has-text("src")');
  await page.click('.tree-row:has-text("scripts")');
  await page.waitForSelector('.tree-row:has-text("build.ps1")', { timeout: 5000 });
  const icons = await page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('.tree-row')].map((r) => [r.querySelector('.tree-name')?.textContent, r.querySelector('.file-icon')?.getAttribute('data-icon')]),
    ),
  );
  const wanted = {
    src: 'folder-open',
    'app.ts': 'typescript',
    'App.tsx': 'react',
    'style.css': 'css',
    'index.html': 'html',
    'build.ps1': 'powershell',
    'plan.md': 'markdown',
    'README.md': 'readme',
    'CLAUDE.md': 'agent',
    'package.json': 'npm',
    'tsconfig.json': 'tsconfig',
    '.gitignore': 'git',
    'daten.csv': 'table',
    'logo.svg': 'image',
    'neu.txt': 'text',
  };
  const wrong = Object.entries(wanted).filter(([name, icon]) => icons[name] !== icon);
  check(wrong.length === 0, 'Dateisymbole nach Typ' + (wrong.length ? ': ' + JSON.stringify(Object.fromEntries(wrong.map(([n]) => [n, icons[n]]))) : ''));
  await page.screenshot({ path: join(outDir, '2-dateibaum-git.png') });

  // Git-Seitenleiste
  await page.click('.rail-btn:has-text("Git")');
  await page.waitForSelector('.mini-row', { timeout: 8000 });
  const files = await page.locator('.git-file .git-name').allTextContents();
  check(files.includes('neu.txt') && files.includes('plan.md'), 'Git-Änderungen: ' + JSON.stringify(files));
  check((await page.locator('.mini-row').count()) === 6, 'Verlauf zeigt alle 6 Commits');
  check((await page.locator('.mini-row svg.graph-cell').count()) === 6, 'Graph als SVG gezeichnet');
  check((await page.locator('.ref-head').first().textContent())?.includes('main') ?? false, 'Aktueller Branch markiert');
  check((await page.locator('.ref-tag').count()) >= 1 && (await page.locator('.ref-branch').count()) >= 1, 'Tag- und Branch-Etiketten');

  // Großer Verlauf + Commit-Details
  await page.click('.mini-row:has-text("Suche zusammengeführt")');
  await page.waitForSelector('.git-history .hrow', { timeout: 5000 });
  await page.waitForSelector('.commit-details .git-file', { timeout: 5000 });
  const changed = await page.locator('.commit-details .git-name').allTextContents();
  check(changed.includes('suche.txt'), 'Merge-Commit zeigt geänderte Dateien: ' + JSON.stringify(changed));
  // bei nur einer Datei ist ihr Diff schon offen
  if ((await page.locator('.commit-details .git-file.active').count()) === 0) await page.click('.commit-details .git-file:has-text("suche.txt")');
  await page.waitForSelector('.commit-details .diff-line.add', { timeout: 5000 });
  check(true, 'Diff im Commit-Detail');
  check((await page.locator('.hrow.wip').count()) === 1, 'Nicht committete Änderungen werden angezeigt');
  await page.screenshot({ path: join(outDir, '3-git-verlauf.png') });
  const explainPrompt = await copiedBy(page.locator('.copy-explain-prompt'), 'Please briefly explain');
  check(explainPrompt.includes('Suche zusammengeführt') && explainPrompt.includes('Beispielprojekt'), 'Prompt „Commit erklären“ kopiert: ' + explainPrompt);

  // ---------------------------------------------------------------- Agents: `prsm` in a terminal
  // An agent opens a terminal for a server in the background, waits for its output and reads it;
  // the user's own terminals don't take its orders.
  await page.keyboard.press(`${MOD}+Shift+T`);
  await waitPrompt(page, `${visiblePage} .pane.focused`);
  const callerId = await page.evaluate((sel) => document.querySelector(`${sel} .pane.focused`)?.getAttribute('data-view-id'), visiblePage);
  const tabState = () =>
    page.evaluate(() => {
      const tabs = [...document.querySelectorAll('.tab')];
      return { count: tabs.length, active: tabs.findIndex((t) => t.classList.contains('active')), attention: tabs.filter((t) => t.classList.contains('attention')).length };
    });
  const beforeAgent = await tabState();
  const runPrsm = async (args) => {
    await page.keyboard.type(prsmCommand(args));
    await page.keyboard.press('Enter');
  };
  /** last match of `re` in the visible tab's text (output, not the typed command) */
  const visibleMatch = (re, timeout = 20000) =>
    page
      .waitForFunction(([sel, source]) => [...(document.querySelector(sel)?.textContent ?? '').matchAll(new RegExp(source, 'g'))].at(-1)?.[1] ?? null, [visiblePage, re.source], { timeout })
      .then((h) => h.jsonValue())
      .catch(() => null);
  await runPrsm(['terminal', 'open', '--title', 'Agent server', serverCommand('agent', 60)]);
  const agentId = await visibleMatch(/Opened terminal (term-[\w-]+)/);
  const afterAgent = await tabState();
  check(
    !!agentId && afterAgent.count === beforeAgent.count + 1 && afterAgent.active === beforeAgent.active && afterAgent.attention === 1,
    'prsm terminal open: new tab in the background with a dot: ' + JSON.stringify({ agentId, beforeAgent, afterAgent }),
  );
  await runPrsm(['terminal', 'wait', agentId ?? 'x', '--for', 'agent-2', '--timeout', '20']);
  check(!!(await visibleMatch(/Matched: (agent-2)/)), 'prsm terminal wait: the server in the background tab is running');
  await runPrsm(['terminal', 'read', agentId ?? 'x', '--lines', '5']);
  check(!!(await visibleMatch(/\[term-[\w-]+ – (running): /)), 'prsm terminal read: output and state of the terminal');
  const userTerminal = await page.evaluate(
    (own) => [...document.querySelectorAll('.pane[data-view-id^="term-"]')].map((p) => p.getAttribute('data-view-id')).find((id) => id !== own),
    callerId,
  );
  await runPrsm(['terminal', 'stop', userTerminal ?? 'x']);
  check(!!(await visibleMatch(/(belongs to the user)/)), 'The user’s own terminals take no orders from agents');
  const focusInCaller = () =>
    page.evaluate(([sel, id]) => !!document.activeElement?.closest(`${sel} .pane[data-view-id="${id}"]`), [visiblePage, callerId]);
  check(await focusInCaller(), 'The keyboard focus stays in the agent’s terminal');

  // An HTML page beside the terminal: reloads when one of its files changes, saves choices and
  // downloads next to itself without reloading, and gets them back after a reload.
  mkdirSync(join(project, 'review'));
  const reviewPage = (version) => `<!doctype html>
<html><head><meta charset="utf-8"><title>Review</title><link rel="stylesheet" href="style.css"></head>
<body><h1 id="title">${version}</h1><p id="boot"></p><p id="restored"></p><p id="accent"></p><p id="visits"></p>
<button id="pick">Pick A</button> <button id="export">Export</button> <img src="missing.png" alt="">
<script>
console.warn('page-warning-x');
document.getElementById('boot').textContent = 'boot-' + Math.random().toString(36).slice(2);
document.getElementById('accent').textContent = getComputedStyle(document.documentElement).getPropertyValue('--prsm-accent').trim();
const visits = Number(localStorage.getItem('visits') || 0) + 1;
localStorage.setItem('visits', String(visits));
document.getElementById('visits').textContent = 'visits-' + visits;
prsm.load('choices').then((c) => { document.getElementById('restored').textContent = 'restored-' + (c ? c.pick : 'none'); });
document.getElementById('pick').onclick = () => prsm.save('choices', { pick: 'A' }).then(() => { document.getElementById('pick').textContent = 'saved'; });
document.getElementById('export').onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ exported: true })], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'export.json';
  a.click();
  URL.revokeObjectURL(url);
};
</script></body></html>
`;
  write('review/page.html', reviewPage('Version 1'));
  write('review/style.css', 'h1 { color: rgb(1, 2, 3); }\n');
  await runPrsm(['open', 'review/page.html', '--right']);
  const viewId = await visibleMatch(/\(view (web-[\w-]+)\)/);
  const frame = page.frameLocator(`${visiblePage} .web-frame`);
  const frameText = (id) => frame.locator(`#${id}`).textContent({ timeout: 10000 }).catch(() => null);
  const waitFrameText = async (id, wanted, timeout = 10000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(100)) if ((await frameText(id)) === wanted) return true;
    return false;
  };
  const shown = (await waitFrameText('title', 'Version 1', 15000)) && (await waitFrameText('restored', 'restored-none'));
  const accent = await frameText('accent');
  check(shown && /^#[0-9a-f]{6}$/i.test(accent ?? ''), 'prsm open: the page shows up beside the terminal, with PRSM’s colors: ' + accent);
  check(await focusInCaller(), 'The page doesn’t take the keyboard focus');
  const boot = await frameText('boot');
  await frame.locator('#pick').click();
  await waitFrameText('pick', 'saved');
  const readJson = (file) => {
    try {
      return JSON.parse(readFileSync(join(project, 'review', file), 'utf8'));
    } catch {
      return null;
    }
  };
  await frame.locator('#export').click();
  let exported = null;
  for (let i = 0; i < 50 && !exported; i++, await page.waitForTimeout(100)) exported = readJson('export.json');
  write('review/notes.txt', 'not part of the page\n');
  await page.waitForTimeout(800);
  check(
    readJson('choices.json')?.pick === 'A' && exported?.exported === true && (await frameText('boot')) === boot,
    'prsm.save and a download land next to the page, without reloading it: ' + JSON.stringify({ choices: readJson('choices.json'), exported }),
  );
  write('review/style.css', 'h1 { color: rgb(4, 5, 6); }\n');
  let color = '';
  for (let i = 0; i < 50 && color !== 'rgb(4, 5, 6)'; i++, await page.waitForTimeout(100)) {
    color = await frame.locator('#title').evaluate((e) => getComputedStyle(e).color, null, { timeout: 2000 }).catch(() => '');
  }
  check(
    color === 'rgb(4, 5, 6)' && (await waitFrameText('restored', 'restored-A')) && (await frameText('visits')) === 'visits-2',
    'A changed stylesheet reloads the page; prsm.load and localStorage bring the state back: ' + JSON.stringify({ color, visits: await frameText('visits') }),
  );
  write('review/page.html', reviewPage('Version 2'));
  check(await waitFrameText('title', 'Version 2'), 'The changed page shows up by itself');
  // Videos and other media load in pieces: the view answers Range requests with 206
  write('review/clip.bin', '0123456789abcdef');
  const ranged = await frame
    .locator('body')
    .evaluate(async () => {
      const part = await fetch('clip.bin', { headers: { Range: 'bytes=4-9' } });
      const tail = await fetch('clip.bin', { headers: { Range: 'bytes=-3' } });
      const whole = await fetch('clip.bin');
      return [part.status, part.headers.get('content-range'), await part.text(), tail.status, await tail.text(), whole.status, whole.headers.get('accept-ranges'), await whole.text()];
    }, null, { timeout: 10000 })
    .catch((e) => String(e));
  check(
    JSON.stringify(ranged) === JSON.stringify([206, 'bytes 4-9/16', '456789', 206, 'def', 200, 'bytes', '0123456789abcdef']),
    'The view answers Range requests, so videos stream and seek: ' + JSON.stringify(ranged),
  );
  await page.screenshot({ path: join(outDir, '4-agent-view.png') });

  // Agents check what they built: a screenshot rendered out of sight, with the problems while loading,
  // and the console errors of the page in the view
  const focusCaller = () => page.click(`${visiblePage} .pane[data-view-id="${callerId}"] .terminal-pane`);
  await focusCaller();
  await runPrsm(['screenshot', 'review/page.html', '--width', '800', '--height', '600']);
  const shotSize = await visibleMatch(/Screenshot \((\d+×\d+)\)/);
  const shotPath = await visibleMatch(/Screenshot \(\d+×\d+\): (.+?\.png)/);
  const shotMissing = await visibleMatch(/(Not found: review\/missing\.png)/, 5000);
  const shotWarning = await visibleMatch(/warning: (page-warning-x)/, 5000);
  check(
    shotSize === '800×600' && !!shotPath && existsSync(shotPath) && !!shotMissing && !!shotWarning,
    'prsm screenshot: PNG of the page with its problems: ' + JSON.stringify({ shotSize, shotPath, shotMissing, shotWarning }),
  );
  await runPrsm(['view', 'errors', viewId ?? 'x']);
  const liveProblems = await visibleMatch(/(\d+ problem\(s\) since it loaded)/);
  const liveWarning = await visibleMatch(/warning: (page-warning-x)/, 5000);
  check(!!liveProblems && !!liveWarning, 'prsm view errors: console errors of the page in the view: ' + liveProblems);

  // closes the server terminal it opened; then MCP: the same functions as tools
  await runPrsm(['terminal', 'close', agentId ?? 'x']);
  await page.waitForFunction((n) => document.querySelectorAll('.tab').length === n, beforeAgent.count, { timeout: 5000 }).catch(() => {});
  check((await tabState()).count === beforeAgent.count, 'prsm terminal close closes the agent’s terminal');
  await page.keyboard.type(`node "${mcpProbe.replace(/\\/g, '/')}" "${join(project, 'review', 'page.html').replace(/\\/g, '/')}"`);
  await page.keyboard.press('Enter');
  const mcp = await visibleMatch(/mcp-probe:(\d+:[\w-]+:[\w-]+):end/);
  check(mcp === '13:list-ok:image-ok', 'MCP server: lists the tools, runs them, returns screenshots as images: ' + mcp);
  // the probe ends a moment after its output (Git Bash takes a while); still running, it would hold up closing PRSM
  await waitPrompt(page, `${visiblePage} .pane.focused`);

  // ---------------------------------------------------------------- A terminal wants the user
  // prsm notify, an agent that falls quiet after working, and a bell: badge on the project, ✳ on the
  // terminal, a toast or (window in the background) a desktop notification; looking at it clears it.
  await runPrsm(['terminal', 'open', '--title', 'Helper', sumCommand('helper', 1, 1)]);
  const helperId = await visibleMatch(/Opened terminal (term-[\w-]+)/);
  await runPrsm(['terminal', 'wait', helperId ?? 'x', '--timeout', '20']);
  await visibleMatch(/(The command has finished)/);
  const notifiedWith = async (text, timeout = 8000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(200)) {
      if ((await page.evaluate(() => document.querySelector('.toast')?.textContent ?? '')).includes(text)) return 'toast';
      const desktop = await app.evaluate(() => (globalThis.prsmTestNotifications ?? []).map((n) => `${n.title} ${n.body}`).join('\n'));
      if (desktop.includes(text)) return 'notification';
    }
    return null;
  };
  const waitingBadge = (present, timeout = 15000) =>
    page
      .waitForFunction((p) => !!document.querySelector('.proj.active .proj-wait') === p, present, { timeout })
      .then(
        () => true,
        () => false,
      );
  const tabIndexOf = (viewIdToFind) =>
    page.evaluate((id) => [...document.querySelectorAll('.tab-page')].findIndex((p) => p.querySelector(`.pane[data-view-id="${id}"]`)), viewIdToFind);
  const lookAt = async (id) => {
    await page.locator('.tab').nth(await tabIndexOf(id)).click();
    await page.waitForTimeout(200);
  };
  const backToCaller = async () => {
    await lookAt(callerId);
    await focusCaller();
  };
  await runPrsm(['terminal', 'send', helperId ?? 'x', prsmCommand(['notify', 'Rating page ready'])]);
  const notifyShown = await notifiedWith('Rating page ready');
  check((await waitingBadge(true)) && !!notifyShown, 'prsm notify: badge on the project and ' + notifyShown);
  await lookAt(helperId);
  check(await waitingBadge(false, 3000), 'Looking at the terminal clears it');
  await backToCaller();
  await runPrsm(['terminal', 'send', helperId ?? 'x', functionCommand('claude', `node "${fakeAgent.replace(/\\/g, '/')}"`)]);
  await page.waitForTimeout(500);
  await runPrsm(['terminal', 'send', helperId ?? 'x', 'claude']);
  const quietShown = (await waitingBadge(true, 25000)) && (await notifiedWith('Claude is waiting for you'));
  check(!!quietShown, 'An agent that falls quiet after working is waiting: ' + quietShown);
  await page.screenshot({ path: join(outDir, '5-waiting.png') });
  await runPrsm(['terminal', 'stop', helperId ?? 'x']);
  await lookAt(helperId);
  await backToCaller();
  await runPrsm(['terminal', 'send', helperId ?? 'x', bellCommand]);
  const bellShown = (await waitingBadge(true)) && (await notifiedWith('rang the bell'));
  check(!!bellShown, 'A bell in a terminal in the background: ' + bellShown);
  await runPrsm(['terminal', 'close', helperId ?? 'x']);
  check(await waitingBadge(false, 5000), 'Closing the terminal clears it');

  // ---------------------------------------------------------------- Skill library
  await page.click('.rail-btn:has-text("Skills")');
  await page.waitForSelector('.panel-title:text-is("Skills")', { timeout: 5000 });
  await page.waitForSelector('.panel .hint:has-text("No skills yet")', { timeout: 5000 });
  await page.click('.panel-head .icon-btn[title="New skill in the library"]');
  await page.fill('.dialog input', 'review-ui');
  await page.fill('.dialog textarea', 'Checks UI changes against the design rules. Use when reviewing UI.');
  await page.click('.dialog button[type=submit]');
  await page.waitForSelector('.skill.missing:has-text("review-ui")', { timeout: 5000 });
  const skillOpened = await page
    .waitForFunction(() => document.querySelector('.tab.active .tab-title')?.textContent === 'SKILL.md', null, { timeout: 5000 })
    .then(
      () => true,
      () => false,
    );
  check(skillOpened && existsSync(join(userData, 'skills', 'review-ui', 'SKILL.md')), 'New skill in the library, its SKILL.md opens');
  await page.hover('.skill:has-text("review-ui")');
  await page.click('.skill:has-text("review-ui") .skill-add');
  const projectSkill = join(project, '.claude', 'skills', 'review-ui', 'SKILL.md');
  await page.waitForSelector('.skill.same:has-text("review-ui")', { timeout: 5000 }).catch(() => {});
  check(existsSync(projectSkill) && readFileSync(projectSkill, 'utf8').includes('description: Checks UI changes'), 'Skill from the library added to the project (.claude/skills)');
  writeFileSync(projectSkill, readFileSync(projectSkill, 'utf8') + '\nChanged in the project.\n');
  mkdirSync(join(project, '.agents', 'skills', 'local-only'), { recursive: true });
  write('.agents/skills/local-only/SKILL.md', '---\nname: local-only\ndescription: >\n  Only in this\n  project.\n---\n\n# Local\n');
  const recognized = await page
    .waitForFunction(
      () =>
        !!document.querySelector('.skill.differs') &&
        [...document.querySelectorAll('.skill.project-only')].some((r) => r.textContent?.includes('local-only') && r.textContent.includes('Only in this project.')),
      null,
      { timeout: 10000 },
    )
    .then(
      () => true,
      () => false,
    );
  check(recognized, 'A changed copy and a skill only in the project are recognized');
  await page.click('.skill.project-only:has-text("local-only") .btn');
  await page.waitForSelector('.skill.same:has-text("local-only")', { timeout: 5000 }).catch(() => {});
  check(existsSync(join(userData, 'skills', 'local-only', 'SKILL.md')), 'A skill of the project goes into the library');
  await page.click('.skill:has-text("review-ui")', { button: 'right' });
  await page.click('.menu-item:has-text("Remove from this project")');
  await page.click('.dialog button[type=submit]');
  await page.waitForSelector('.skill.missing:has-text("review-ui")', { timeout: 5000 }).catch(() => {});
  check(!existsSync(join(project, '.claude', 'skills', 'review-ui')) && existsSync(join(userData, 'skills', 'review-ui')), 'Removed from the project, still in the library');
  await page.screenshot({ path: join(outDir, '6-skills.png') });

  // Suche
  await page.keyboard.press(`${MOD}+Shift+P`);
  await page.waitForSelector('.palette');
  await page.keyboard.type('begr');
  await page.waitForTimeout(150);
  check((await page.locator('.pal-item.selected .pal-label').textContent())?.includes('Begrüßung') ?? false, 'Suche findet gemerkten Befehl');
  await page.keyboard.press('Escape');

  check(errors.length === 0, 'Keine Fehler in der Konsole' + (errors.length ? ': ' + errors.join(' | ') : ''));
} catch (e) {
  failed = true;
  console.log('FEHLER ' + e.message);
  const page = app.windows()[0];
  if (page) await page.screenshot({ path: join(outDir, 'fehler.png') }).catch(() => {});
} finally {
  await app.close().catch(() => {});
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {
    // Windows hält manchmal noch Dateien fest
  }
}

console.log('Screenshots: ' + outDir);
process.exit(failed ? 1 : 0);
