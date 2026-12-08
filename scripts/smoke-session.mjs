// Rauchtest Arbeitsstand: PRSM wie am Feierabend schließen und wieder öffnen.
// Tabs, Kacheln, Ordner und Inhalt der Terminals müssen wiederkommen; was beim
// Schließen lief, steht in der Eingabezeile, läuft aber erst nach Enter.
//   npm run build && node scripts/smoke-session.mjs [ausgabeordner]
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { electronPath, sleepCommand, sumCommand, waitBelowRestored, waitPrompt } from './smoke-lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(process.argv[2] ?? join(root, 'out', 'smoke'));
mkdirSync(outDir, { recursive: true });

const work = mkdtempSync(join(tmpdir(), 'prsm-session-'));
const project = join(work, 'Weitermachen');
mkdirSync(join(project, 'unterordner'), { recursive: true });
writeFileSync(join(project, 'notizen.md'), '# Notizen\n');
writeFileSync(join(project, 'seite.html'), '<!doctype html><html><head><meta charset="utf-8"></head><body><h1>Seite von gestern</h1></body></html>\n');
const userData = join(work, 'userdata');
const sessionFile = join(userData, 'prsm-session.json');

const RUNNING = sleepCommand(300);
const visiblePage = '.tab-page[style*="flex"]';

let failed = false;
const check = (ok, label) => {
  console.log((ok ? 'OK    ' : 'FEHLER') + ' ' + label);
  if (!ok) failed = true;
};

async function launch(args) {
  const app = await electron.launch({ executablePath: electronPath, args: [root, ...args], env: { ...process.env, PRSM_USER_DATA: userData } });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.waitForSelector('.xterm-rows', { timeout: 15000 });
  // meldet über die Konsole des Hauptprozesses, wenn PRSM sich beendet
  const quit = new Promise((resolve) => app.process().stdout.on('data', (d) => d.toString().includes('PRSM-QUIT') && resolve(true)));
  await app.evaluate(({ app }) => app.on('quit', () => console.log('PRSM-QUIT')));
  return { app, page, errors, quit };
}

/** Schließt das Fenster wie ein Klick auf ✕. */
const closeWindow = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());

const timeout = (ms) => new Promise((resolve) => setTimeout(() => resolve(false), ms));

/**
 * Schließt wie ein Klick auf ✕, bestätigt die Rückfrage und wartet, bis PRSM sich beendet.
 * Danach wartet Electron nur noch darauf, dass sich der Debugger von Playwright trennt;
 * app.close() hinge dabei, also wird der Testprozess selbst beendet.
 */
async function closeConfirmed(app, page, quit) {
  await closeWindow(app);
  await page.waitForSelector('.dialog', { timeout: 5000 });
  await page.click('.dialog button[type=submit]');
  const ok = await Promise.race([quit, timeout(10000)]);
  app.process().kill();
  return ok;
}

const paneText = (page, index) => page.locator(`${visiblePage} .pane`).nth(index).evaluate((el) => el.textContent ?? '');

// ---------------------------------------------------------------- Tag 1: arbeiten und schließen
{
  const { app, page, errors, quit } = await launch([project]);
  try {
    await waitPrompt(page, visiblePage);
    await page.click('.terminal-pane');
    await page.keyboard.type('cd unterordner');
    await page.keyboard.press('Enter');
    await page.keyboard.type(sumCommand('gestern', 20, 22));
    await page.keyboard.press('Enter');
    await page.waitForFunction((sel) => document.querySelector(sel)?.textContent?.includes('gestern-42'), visiblePage, { timeout: 10000 });

    await page.dblclick('.tab.active .tab-title');
    await page.fill('.tab .inline-rename', 'Arbeit');
    await page.keyboard.press('Enter');

    // rechts daneben ein zweites Terminal, in dem beim Schließen noch etwas läuft
    await page.click('.tabbar-actions .pane-btn[title^="Terminal to the right"]');
    await page.waitForFunction((sel) => document.querySelectorAll(`${sel} .pane`).length === 2, visiblePage, { timeout: 5000 });
    await waitPrompt(page, `${visiblePage} .pane`, { index: 1 });
    await page.keyboard.type(RUNNING);
    await page.keyboard.press('Enter');
    await page.waitForFunction(([sel, t]) => document.querySelector(`${sel} .pane.focused .pane-title`)?.textContent === t, [visiblePage, RUNNING], { timeout: 5000 });

    // eine Datei in eigenem Tab, danach zurück zum ersten Tab
    await page.click('.rail-btn:has-text("Files")');
    await page.click('.tree-row:has-text("notizen.md")');
    await page.waitForSelector('.markdown h1', { timeout: 5000 });
    // an HTML page as a preview (right-click in the file tree)
    await page.click('.tree-row:has-text("seite.html")', { button: 'right' });
    await page.click('.menu-item:has-text("Open preview")');
    await page.frameLocator(`${visiblePage} .web-frame`).locator('h1:has-text("Seite von gestern")').waitFor({ timeout: 10000 });
    await page.locator('.tab').first().click();
    await page.waitForTimeout(1500); // laufendes Sichern abwarten

    // Schließen: Rückfrage, weil noch ein Befehl läuft. Erst abbrechen …
    await closeWindow(app);
    await page.waitForSelector('.dialog', { timeout: 5000 });
    const question = (await page.locator('.dialog').textContent()) ?? '';
    check(question.includes(RUNNING) && question.includes('Weitermachen'), 'Rückfrage beim Schließen nennt den laufenden Befehl: ' + question);
    await page.screenshot({ path: join(outDir, 'arbeitsstand-1-rueckfrage.png') });
    await page.click('.dialog button[type=button]');
    await page.waitForTimeout(3500); // länger als die Wartezeit des Hauptprozesses
    check(!app.windows()[0]?.isClosed() && (await page.locator('.dialog').count()) === 0, 'Abbrechen lässt das Fenster offen');

    // … dann wirklich schließen
    check(await closeConfirmed(app, page, quit), 'PRSM beendet sich nach Bestätigung');
    check(errors.length === 0, 'Tag 1 ohne Fehler in der Konsole' + (errors.length ? ': ' + errors.join(' | ') : ''));

    const saved = JSON.parse(readFileSync(sessionFile, 'utf8'));
    const terminals = Object.values(saved.terminals);
    check(!!saved.savedAt && saved.workspaces.length === 1 && saved.workspaces[0].tabs.length === 3, 'Arbeitsstand gesichert (1 Projekt, 3 Tabs)');
    check(terminals.some((t) => t.text?.includes('gestern-42') && t.cwd.endsWith('unterordner')), 'Terminal-Inhalt und Ordner gesichert');
    check(terminals.some((t) => t.command === RUNNING), 'Laufender Befehl gesichert');
  } catch (e) {
    failed = true;
    console.log('FEHLER ' + e.message);
    await page.screenshot({ path: join(outDir, 'fehler-arbeitsstand-1.png') }).catch(() => {});
    app.process().kill();
  }
}

// ---------------------------------------------------------------- Tag 2: wieder öffnen, ohne Ordner beim Start
if (!failed) {
  const { app, page, errors, quit } = await launch([]);
  try {
    const tabs = await page.locator('.tab .tab-title').allTextContents();
    check(tabs.length === 3 && tabs[0] === 'Arbeit' && tabs[2] === 'seite.html', 'Tabs wiederhergestellt: ' + JSON.stringify(tabs));
    check((await page.locator('.tab.active .tab-title').textContent()) === 'Arbeit', 'Aktiver Tab wiederhergestellt');
    check((await page.locator(`${visiblePage} .pane`).count()) === 2, 'Kacheln wiederhergestellt');

    // the pane title follows the folder the shell reports at its prompt
    await waitPrompt(page, `${visiblePage} .pane`);
    const folder = await page.locator(`${visiblePage} .pane .pane-title`).first().textContent();
    check(folder === 'unterordner', "Terminal starts in yesterday's folder: " + folder);
    // ConPTY zeichnet beim Ändern der Größe neu: der alte Inhalt muss das überstehen
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      const b = w.getBounds();
      w.setBounds({ ...b, width: b.width - 150 });
    });
    await page.waitForTimeout(1500);
    const first = await paneText(page, 0);
    check(first.includes('gestern-42') && first.includes('──── Saved '), 'Inhalt von gestern steht sichtbar über dem neuen Prompt');

    await waitBelowRestored(page, `${visiblePage} .pane`, RUNNING, { index: 1 });
    await page.waitForTimeout(1000);
    const titleBefore = await page.locator(`${visiblePage} .pane .pane-title`).nth(1).textContent();
    check(titleBefore !== RUNNING, 'Befehl von gestern steht in der Eingabezeile, läuft aber nicht: ' + titleBefore);
    await page.locator(`${visiblePage} .pane`).nth(1).click();
    await page.keyboard.press('Enter');
    await page.waitForFunction(([sel, t]) => document.querySelectorAll(`${sel} .pane .pane-title`)[1]?.textContent === t, [visiblePage, RUNNING], { timeout: 5000 });
    check(true, 'Enter startet ihn wieder');
    await page.screenshot({ path: join(outDir, 'arbeitsstand-2-wieder-offen.png') });

    await page.locator('.tab').nth(1).click();
    await page.waitForSelector(`${visiblePage} .markdown h1`, { timeout: 5000 });
    check(true, 'Datei-Tab wiederhergestellt');
    await page.locator('.tab').nth(2).click();
    const restoredPage = await page
      .frameLocator(`${visiblePage} .web-frame`)
      .locator('h1:has-text("Seite von gestern")')
      .waitFor({ timeout: 10000 })
      .then(
        () => true,
        () => false,
      );
    check(restoredPage, 'HTML preview restored');
    check(errors.length === 0, 'Tag 2 ohne Fehler in der Konsole' + (errors.length ? ': ' + errors.join(' | ') : ''));

    check(await closeConfirmed(app, page, quit), 'PRSM beendet sich auch an Tag 2');
  } catch (e) {
    failed = true;
    console.log('FEHLER ' + e.message);
    await page.screenshot({ path: join(outDir, 'fehler-arbeitsstand-2.png') }).catch(() => {});
    app.process().kill();
  }
}

try {
  rmSync(work, { recursive: true, force: true });
} catch {
  // Windows hält manchmal noch Dateien fest
}
console.log('Screenshots: ' + outDir);
process.exit(failed ? 1 : 0);
