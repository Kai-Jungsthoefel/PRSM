// Rauchtest: startet die gebaute App mit einem Testprojekt, tippt im Terminal,
// teilt Kacheln, öffnet Markdown, Git und die Suche und legt Screenshots ab.
//   npm run build && node scripts/smoke.mjs [ausgabeordner]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { electronPath, envCommand, failCommand, MOD, PASTED_IMAGE, serverCommand, sumCommand, waitPrompt } from './smoke-lib.mjs';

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

// Turns on mouse tracking like Claude Code and shows every input it gets; q quits
const mouseEcho = join(work, 'mouse-echo.mjs');
writeFileSync(
  mouseEcho,
  String.raw`process.stdin.setRawMode(true);
process.stdout.write('\x1b[?1000h\x1b[?1006h\x1b[?2004hmouse-ready\r\n');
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

// ---------------------------------------------------------------- App starten
// So, als wäre PRSM mit `npm start` gestartet: Diese Spuren dürfen in den Terminals nicht ankommen
const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
const npmBin = join(root, 'node_modules', '.bin');
const npmStartEnv = { NODE_ENV: 'production', npm_lifecycle_event: 'start', INIT_CWD: root, [pathKey]: npmBin + delimiter + process.env[pathKey] };
const app = await electron.launch({
  executablePath: electronPath,
  args: [root, project],
  env: { ...process.env, ...npmStartEnv, PRSM_USER_DATA: join(work, 'userdata') },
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
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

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
