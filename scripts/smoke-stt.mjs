// Rauchtest Spracheingabe.
//   Teil A (immer): Tastenlogik der rechten Strg-Taste und das Angebot zur Einrichtung, ohne Modell.
//   Teil B (nur wenn eingerichtet): Die Windows-Sprachausgabe spricht einen deutschen Satz in eine WAV-Datei,
//   Chromium gibt sie PRSM als Mikrofon, und der erkannte Text muss im Terminal und in einem Eingabefeld
//   landen, ohne dass Enter gedrückt wird. Die Erkennung wählt selbst Grafikkarte oder Prozessor.
//   Teil C (nur wenn eingerichtet): dasselbe einmal erzwungen auf dem Prozessor (der Weg ohne Grafikkarte).
//   npm run build && node scripts/smoke-stt.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { clearCommand, electronPath, isMac, isWindows, waitPrompt } from './smoke-lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// as in src/main/stt.ts
const sttDir =
  process.env.PRSM_STT_DIR ??
  (isWindows
    ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'prsm', 'stt')
    : isMac
      ? join(homedir(), 'Library', 'Application Support', 'prsm', 'stt')
      : join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'prsm', 'stt'));
// the key to hold: right Ctrl, on the Mac right ⌥
const HOLD = isMac ? 'AltRight' : 'ControlRight';
const HOLD_NAME = isMac ? 'right ⌥' : 'right Ctrl';
const sttReady = existsSync(join(sttDir, 'ggml-parakeet-tdt-0.6b-v3-q8_0.bin'));

const work = mkdtempSync(join(tmpdir(), 'prsm-stt-'));
const project = join(work, 'Diktat');
mkdirSync(project, { recursive: true });
writeFileSync(join(project, 'notizen.md'), '# Notizen\n');

let failed = false;
const check = (ok, label) => {
  console.log((ok ? 'OK    ' : 'FEHLER') + ' ' + label);
  if (!ok) failed = true;
};

const visiblePage = '.tab-page[style*="flex"]';

async function launch(env, extraArgs = []) {
  const app = await electron.launch({
    executablePath: electronPath,
    args: [root, project, ...extraArgs],
    env: { ...process.env, PRSM_USER_DATA: join(work, 'userdata-' + Math.random().toString(36).slice(2)), ...env },
  });
  try {
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    // großzügig: Laufen andere Electron-Tests gleichzeitig, startet die App deutlich langsamer
    await page.waitForSelector('.xterm-rows', { timeout: 45000 });
    await waitPrompt(page, visiblePage, { timeout: 30000 });
    await page.click('.terminal-pane');
    return { app, page, errors };
  } catch (err) {
    // sonst bleibt die App nach einem gescheiterten Start offen
    await app.close().catch(() => {});
    throw err;
  }
}

// nur die Zeilen des Terminals: xterm legt im selben Element auch einen <style>-Block ab
const terminalText = (page) => page.evaluate((sel) => document.querySelector(`${sel} .xterm-rows`)?.textContent ?? '', visiblePage);

/** Eingabezeile verwerfen und den Bildschirm leeren: xterm zeigt nur die sichtbaren Zeilen, alte Treffer würden mitzählen oder wegrollen. */
async function clearTerminal(page) {
  await page.keyboard.press('Escape');
  await page.keyboard.type(clearCommand);
  await page.keyboard.press('Enter');
  await page.waitForFunction((sel) => !/anmeldung/i.test((document.querySelector(`${sel} .xterm-rows`)?.textContent ?? '').replace(/\s+/g, '')), visiblePage, { timeout: 10000 });
  await waitPrompt(page, visiblePage, { timeout: 10000 });
}

/** Der eingefügte Text geht erst durch PowerShell und kommt dann zurück auf den Bildschirm: bis zu 5 s darauf warten. */
async function terminalTextWithHit(page) {
  await page
    .waitForFunction((sel) => /anmeldung/i.test((document.querySelector(`${sel} .xterm-rows`)?.textContent ?? '').replace(/\s+/g, '')), visiblePage, { timeout: 5000 })
    .catch(() => {});
  return terminalText(page);
}

// ---------------------------------------------------------------- Teil A: ohne Modell
{
  const empty = join(work, 'kein-modell');
  mkdirSync(empty);
  const { app, page, errors } = await launch({ PRSM_STT_DIR: empty });
  try {
    check((await page.locator('.tabbar-actions .pane-btn.mic').count()) === 1, 'Mikrofon-Knopf in der Tableiste');

    await page.keyboard.down(HOLD);
    await page.waitForTimeout(80);
    await page.keyboard.up(HOLD);
    await page.waitForTimeout(500);
    check((await page.locator('.dialog').count()) === 0, `Briefly tapping ${HOLD_NAME} does nothing`);

    await page.keyboard.down(HOLD);
    await page.waitForTimeout(60);
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(400);
    await page.keyboard.up(HOLD);
    await page.waitForTimeout(200);
    check((await page.locator('.dialog').count()) === 0, `${HOLD_NAME} + C stays a normal shortcut`);

    await page.keyboard.down(HOLD);
    await page.waitForSelector('.dialog', { timeout: 3000 }).catch(() => {});
    await page.keyboard.up(HOLD);
    const title = await page.locator('.dialog h2').textContent().catch(() => '');
    const buttons = await page.locator('.dialog .dialog-buttons button').allTextContents();
    check(title === 'Set up voice input?' && buttons.includes('Cancel') && buttons.includes('Download'), 'Halten ohne Modell bietet die Einrichtung an: ' + JSON.stringify(buttons));
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dialog', { state: 'detached', timeout: 2000 });

    await page.click('.sb-footer .icon-btn');
    check((await page.locator('.menu-item:has-text("Set up voice input")').count()) === 1, '⚙-Menü bietet die Einrichtung an');
    await page.keyboard.press('Escape');

    check(errors.length === 0, 'Keine Fehler in der Konsole' + (errors.length ? ': ' + errors.join(' | ') : ''));
  } catch (e) {
    check(false, e.message);
  } finally {
    await app.close().catch(() => {});
  }
}

// ---------------------------------------------------------------- Teil B: echte Erkennung
const SENTENCE = 'Bitte schreibe einen Test für die Anmeldung.';
const EXPECT = /anmeldung/i;
// ohne Leerraum zählen: Das Terminal bricht lange Zeilen um, auch mitten im Wort
const hits = (text) => (text.replace(/\s+/g, '').match(/anmeldung/gi) ?? []).length;

function speakToWav(file) {
  const script = [
    'Add-Type -AssemblyName System.Speech',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    "$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -eq 'de-DE' } | Select-Object -First 1",
    "if (-not $v) { exit 3 }",
    '$s.SelectVoice($v.VoiceInfo.Name)',
    '$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)',
    '$s.SetOutputToWaveFile($env:PRSM_TTS_OUT, $fmt)',
    '$s.Speak($env:PRSM_TTS_TEXT)',
    '$s.Dispose()',
  ].join('; ');
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, PRSM_TTS_OUT: file, PRSM_TTS_TEXT: SENTENCE },
      stdio: 'pipe',
    });
  } catch {
    return 0;
  }
  return (statSync(file).size - 44) / 32000;
}

/** Holds right Ctrl (or right ⌥) while the sentence plays and measures the time from release to text. */
async function dictate(page, holdMs, read) {
  await page.keyboard.down(HOLD);
  // appears once the microphone is open
  await page.waitForSelector('.dictation.recording', { timeout: 10000 });
  await page.waitForTimeout(holdMs);
  await page.keyboard.up(HOLD);
  const released = Date.now();
  await page.waitForSelector('.dictation', { state: 'detached', timeout: 60000 });
  return { ms: Date.now() - released, text: await read() };
}

const backendOf = (page) => page.evaluate(() => window.prsm.sttStatus().then((s) => s.backend));

if (!sttReady) {
  console.log('ÜBERSPRUNGEN  Erkennung: Spracheingabe ist nicht eingerichtet (⚙ → Spracheingabe einrichten)');
} else if (!isWindows) {
  console.log('SKIPPED      Recognition: the test sentence comes from Windows speech synthesis');
} else {
  const wav = join(work, 'satz.wav');
  const seconds = speakToWav(wav);
  if (!seconds) {
    console.log('ÜBERSPRUNGEN  Erkennung: keine deutsche Windows-Stimme installiert');
  } else {
    // Chromium spielt die Datei als Mikrofon ab (in Schleife, ab dem Öffnen des Mikrofons)
    const { app, page, errors } = await launch({}, ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`]);
    // Das Mikrofon bleibt zwischen den Diktaten offen und die Datei läuft weiter: Eine spätere Aufnahme
    // beginnt mitten im Satz. Doppelt so lang halten, dann ist der Satz sicher einmal ganz drin.
    const holdMs = Math.round(seconds * 2000) + 400;
    try {
      // 0) a microphone that takes long to open: PRSM says so instead of pretending to record
      await page.evaluate(() => {
        const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = async (c) => {
          await new Promise((r) => setTimeout(r, 2000));
          return open(c);
        };
      });
      await page.keyboard.down(HOLD);
      const starting = await page.waitForSelector('.dictation.starting', { timeout: 1500 }).then(() => true, () => false);
      check(starting && (await page.locator('.dictation.recording').count()) === 0, 'A slow microphone: “Starting the microphone …” instead of “Recording”');
      mkdirSync(join(root, 'out', 'smoke'), { recursive: true });
      await page.screenshot({ path: join(root, 'out', 'smoke', 'stt-starting.png') });
      await page.keyboard.up(HOLD);
      const hint = await page.waitForSelector('.toast', { timeout: 2000 }).then((t) => t.textContent(), () => '');
      check(/still starting/.test(hint ?? ''), 'Released too early: a hint says why nothing was recorded: ' + JSON.stringify(hint));

      // 1) ins Terminal, über die Taste; das erste Mal lädt eventuell noch das Modell
      const first = await dictate(page, holdMs, () => terminalTextWithHit(page));
      check(
        hits(first.text) > 0,
        `Diktat landet im Terminal (${first.ms} ms nach dem Loslassen, eventuell mit Laden des Modells)` +
          (hits(first.text) > 0 ? '' : ': ' + JSON.stringify(first.text.trim().slice(-200))),
      );
      const backend = await backendOf(page);
      check(!!backend, 'Die Erkennung meldet, worauf sie läuft: ' + backend);
      await page.waitForTimeout(800);
      const history = await page.locator('.cmd.history .cmd-line').allTextContents();
      check(!history.some((h) => EXPECT.test(h)), 'Kein Enter: Der Text wurde nicht ausgeführt');
      await clearTerminal(page);

      // 2) ein zweites Mal: jetzt ist das Modell sicher geladen
      const second = await dictate(page, holdMs, () => terminalTextWithHit(page));
      check(hits(second.text) > 0, `Zweites Diktat (${second.ms} ms nach dem Loslassen)` + (hits(second.text) > 0 ? '' : ': ' + JSON.stringify(second.text.trim().slice(-200))));
      // Aufnahme-Nachlauf (200 ms) und Anzeige eingerechnet
      // wohin die Zeit geht: Zeitmarken aus dictation.ts, relativ zum Loslassen (genauer als die Messung
      // von außen, die das Erkennen der verschwundenen Anzeige durch Playwright mitzählt)
      const steps = await page.evaluate(() => {
        const marks = performance.getEntriesByType('mark').filter((m) => m.name.startsWith('stt:'));
        const start = marks.find((m) => m.name === 'stt:loslassen')?.startTime ?? 0;
        return marks.map((m) => [m.name.slice(4), Math.round(m.startTime - start)]);
      });
      const inserted = steps.find(([name]) => name === 'eingefuegt')?.[1] ?? Infinity;
      // without a usable graphics card the recognition alone takes about 1.5 s
      const limit = backend === 'CPU' ? 3000 : 1500;
      check(inserted < limit, `Schnell genug (${backend}, unter ${limit} ms): Text ${inserted} ms nach dem Loslassen im Terminal (${steps.map(([n, t]) => `${n} ${t}`).join(', ')})`);
      await clearTerminal(page);

      // 3) in ein Eingabefeld: Tab umbenennen
      await page.keyboard.press('F2');
      await page.waitForSelector('.tab .inline-rename', { timeout: 3000 });
      const field = await dictate(page, holdMs, () => page.inputValue('.tab .inline-rename'));
      check(EXPECT.test(field.text), 'Diktat landet im fokussierten Eingabefeld: ' + JSON.stringify(field.text));
      await page.keyboard.press('Escape');

      // 4) über den Mikrofon-Knopf: klicken, sprechen, klicken
      await page.click('.terminal-pane');
      await page.click('.tabbar-actions .pane-btn.mic');
      await page.waitForSelector('.dictation.recording', { timeout: 3000 });
      await page.waitForTimeout(holdMs);
      await page.click('.tabbar-actions .pane-btn.mic');
      await page.waitForSelector('.dictation', { state: 'detached', timeout: 60000 });
      const buttonText = await terminalTextWithHit(page);
      check(hits(buttonText) > 0, 'Mikrofon-Knopf: klicken, sprechen, klicken' + (hits(buttonText) > 0 ? '' : ': ' + JSON.stringify(buttonText.trim().slice(-200))));
      await page.keyboard.press('Escape');

      // 5) pressed again while the last dictation is still being recognized: the next one follows by itself
      await clearTerminal(page);
      await page.keyboard.down(HOLD);
      await page.waitForSelector('.dictation.recording', { timeout: 3000 });
      await page.waitForTimeout(holdMs);
      await page.keyboard.up(HOLD);
      await page.waitForSelector('.dictation.busy', { timeout: 1000 });
      await page.keyboard.down(HOLD);
      const followed = await page.waitForSelector('.dictation.recording', { timeout: 10000 }).then(() => true, () => false);
      check(followed, 'Pressing the key again during recognition starts the next dictation');
      if (followed) await page.waitForTimeout(holdMs);
      await page.keyboard.up(HOLD);
      await page.waitForSelector('.dictation', { state: 'detached', timeout: 60000 });
      await page
        .waitForFunction((sel) => ((document.querySelector(`${sel} .xterm-rows`)?.textContent ?? '').replace(/\s+/g, '').match(/anmeldung/gi) ?? []).length >= 2, visiblePage, { timeout: 5000 })
        .catch(() => {});
      const both = await terminalText(page);
      check(hits(both) >= 2, 'Both dictations arrive' + (hits(both) >= 2 ? '' : ': ' + JSON.stringify(both.trim().slice(-300))));
      await clearTerminal(page);

      check(errors.length === 0, 'Keine Fehler in der Konsole' + (errors.length ? ': ' + errors.join(' | ') : ''));
    } catch (e) {
      check(false, e.message);
      await page.screenshot({ path: join(root, 'out', 'smoke-stt-fehler.png') }).catch(() => {});
    } finally {
      await app.close().catch(() => {});
    }

    // ---------------------------------------------------------------- Teil C: erzwungen auf dem Prozessor
    {
      const cpu = await launch({ PRSM_STT_VARIANT: 'default' }, ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`]);
      try {
        // erst warten, bis das Modell geladen ist (PRSM lädt es 5 s nach dem Start vor), dann messen
        for (const end = Date.now() + 60000; !(await backendOf(cpu.page)) && Date.now() < end; ) await cpu.page.waitForTimeout(300);
        const result = await dictate(cpu.page, holdMs, () => terminalTextWithHit(cpu.page));
        const backend = await backendOf(cpu.page);
        check(hits(result.text) > 0 && backend === 'CPU', `Ohne Grafikkarte: Diktat auf dem Prozessor (${result.ms} ms nach dem Loslassen, ${backend})`);
        check(cpu.errors.length === 0, 'Keine Fehler in der Konsole' + (cpu.errors.length ? ': ' + cpu.errors.join(' | ') : ''));
      } catch (e) {
        check(false, 'Prozessor: ' + e.message);
      } finally {
        await cpu.app.close().catch(() => {});
      }
    }
  }
}

try {
  rmSync(work, { recursive: true, force: true });
} catch {
  // Windows hält manchmal noch Dateien fest
}
process.exit(failed ? 1 : 0);
