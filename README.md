# PRSM

**P**rojects · **R**epos · **S**hells · **M**arkdown. Gesprochen wie „Prism“: Ein Prisma fächert einen Lichtstrahl in Farben auf, PRSM fächert ein Fenster in deine Projekte auf.

Ein Fenster für alle Projekte: Terminals, gemerkte Befehle, Dateien und Git. Jedes Projekt hat seine eigene Farbe.

PRSM runs on Windows, macOS and Linux. On the Mac, all shortcuts use ⌘ instead of Ctrl; Ctrl+C interrupts in the terminal as usual.

## Was es kann

- **Projekte**: Die Liste links zeigt unter „Offen“ die Projekte dieser Sitzung (Strg+1 … 9 wechselt) und unter „Zuletzt“ alle anderen. Titelleiste und Akzente nehmen die Farbe des aktiven Projekts an. Rechtsklick auf ein Projekt: umbenennen, Farbe, anheften, schließen.
- **Am nächsten Tag weitermachen**: Abends einfach schließen. Beim nächsten Start ist alles wieder da: offene Projekte, Tabs mit ihren Namen, Kacheln, Dateien, die Seitenleiste.
  - Jedes Terminal startet im Ordner, in dem es zuletzt war. Der Inhalt von damals (bis 2000 Zeilen) steht abgeblendet über dem neuen Prompt, mit einer Trennlinie „Stand vom …“.
  - Was beim Schließen noch lief (z. B. `claude` oder `npm run dev`), steht wieder in der Eingabezeile, läuft aber erst, wenn du Enter drückst.
  - Läuft beim Schließen noch etwas, fragt PRSM vorher nach.
  - It is stored in `prsm-session.json` in PRSM's data folder: `%APPDATA%\prsm`, on the Mac `~/Library/Application Support/prsm`, on Linux `~/.config/prsm`. PRSM saves the layout continuously, so even a crash costs nothing. It saves the terminal content only when closing; the file keeps it until the next start, after that only the layout.
- **Terminals in the window**: terminal tabs per project. On Windows they run PowerShell (version 7 if installed), on the Mac and on Linux your own shell if it is zsh, bash or pwsh (otherwise zsh or bash). Your startup files (`$PROFILE`, `~/.zshrc`, `~/.bashrc` …) and your prompt stay as they are. On the Mac the shells start as login shells, like in the macOS Terminal, so that e.g. Homebrew is in PATH. The environment variable `PRSM_SHELL` picks another shell, e.g. `PRSM_SHELL=pwsh`, or `PRSM_SHELL=bash` for Git's bash on Windows. A tab shows whether something is running (green pulse) and whether an AI agent is running (✳: Claude Code, Codex, OpenCode, Copilot, Gemini or Aider). The terminals get your normal environment, even when PRSM runs via `npm start`: they don't inherit `NODE_ENV`, the `npm_*` variables or PRSM's `node_modules/.bin` in PATH. Otherwise `npm install` would leave out the devDependencies there. What you have set permanently yourself stays.
- **Paste images**: If the clipboard holds a screenshot (e.g. from the Snipping Tool), Ctrl+V saves it as a PNG in the temp folder under `prsm-bilder` (on Linux in a folder that only you own) and pastes the path. Claude then attaches the image. The images are cleaned up after a week.
- **Spracheingabe**: Rechte Strg-Taste gedrückt halten (Mac: rechte ⌥-Taste), sprechen, loslassen. Der erkannte Text landet im aktiven Terminal (für Claude, Codex, PowerShell, egal was dort läuft) oder im gerade fokussierten Eingabefeld. Er wird eingefügt, aber nicht abgeschickt: Enter drückst du selbst. Alternativ das 🎤 rechts in der Tableiste klicken, sprechen, noch einmal klicken (Esc bricht ab).
  - Die Erkennung läuft lokal mit NVIDIA [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) über [whisper.node](https://github.com/mybigday/whisper.node). Sie versteht 25 europäische Sprachen, darunter Deutsch und Englisch, erkennt die Sprache selbst und setzt Satzzeichen. Keine Aufnahme verlässt den Rechner.
  - Sie rechnet auf der Grafikkarte, wenn eine da ist: unter Windows und Linux über Vulkan (NVIDIA, AMD, Intel), auf dem Mac über Metal. Sonst rechnet sie auf dem Prozessor; ein Satz dauert dann etwa eine Sekunde statt einer Zehntelsekunde. Stürzt sie mit Vulkan ab, nimmt PRSM ab dann den Prozessor. Worauf sie läuft, zeigt ⚙.
  - Beim ersten Mal bietet PRSM an, das Modell herunterzuladen (ca. 670 MB, mit fest hinterlegter Prüfsumme). Es liegt unter `%LOCALAPPDATA%\prsm\stt`, auf dem Mac unter `~/Library/Application Support/prsm/stt`, unter Linux unter `~/.local/share/prsm/stt`. Die Einrichtung geht auch über ⚙ → „Spracheingabe einrichten…“.
  - Strg+C und andere Kürzel mit der rechten Strg-Taste funktionieren weiter: Die Aufnahme beginnt erst, wenn die Taste kurz allein gehalten wird.
  - Das Mikrofon ist nur während der Aufnahme offen und danach noch 15 Sekunden, damit ein zweites Diktat sofort losgeht. Das Modell lädt PRSM kurz nach dem Start vor und gibt es nach 30 Minuten ohne Diktat wieder frei.
- **Kacheln**: Ein Tab kann mehrere Terminals, Dateien oder den Git-Verlauf nebeneinander oder untereinander zeigen.
  - Strg+Umschalt+D teilt nach rechts, Strg+Umschalt+U nach unten. Dasselbe geht über die Knöpfe rechts in der Tableiste.
  - Einen Tab auf eine Kachel ziehen: Er dockt links, rechts, oben oder unten an. Verweilt man beim Ziehen kurz über einem anderen Tab, öffnet sich dieser.
  - Kacheln verschiebt man an ihrer Kopfzeile. Auf der Tableiste losgelassen, wird eine Kachel wieder ein eigener Tab.
  - Dragging a divider resizes, Alt+arrow keys (Mac: ⌥⌘+arrow keys) move between panes.
- **Umbenennen**: Doppelklick auf einen Tab oder F2. Kacheln benennt man per Doppelklick auf ihre Kopfzeile um.
- **Befehle**: Alles, was du in einem Terminal eintippst, landet automatisch im Verlauf des Projekts, mit Ordner und Erfolg oder Fehler. Mit ☆ merkst du dir einen Befehl unter einem Namen. ▶ startet ihn in einem neuen Tab, ↵ im aktiven Terminal. Skripte aus der `package.json` werden automatisch angeboten.
- **Suche** (Strg+Umschalt+P): Projekte und gemerkte Befehle aller Projekte, z. B. „glimmis dev“ und Enter.
- **Dateien**: Dateibaum mit farbigen Symbolen je Dateityp (TS, JS, React, Markdown, JSON, CSS, HTML, Bilder, PowerShell, Office, Konfiguration …) und farbigen Ordnern für typische Namen wie `src`, `docs` oder `scripts`. ❯_ öffnet ein Terminal im jeweiligen Ordner. Markdown wird schön angezeigt und aktualisiert sich, wenn der Agent die Datei ändert.
  - Was nicht committet ist, sieht man wie in VS Code auf einen Blick: Dateien bekommen ihren Git-Buchstaben (N neu, M geändert, A hinzugefügt, R umbenannt, ! Konflikt) und ihre Farbe, Ordner mit Änderungen darin einen farbigen Punkt. Gelöschte Dateien stehen durchgestrichen mit D an ihrem alten Platz, ein Klick zeigt die Änderung.
  - Der Baum fragt alle 3 Sekunden den Git-Status ab. Legt ein Agent Dateien an oder löscht sie, erscheint das ohne Neuladen.
- **Kommentare für die KI**: Markiere Text in einer Markdown-Datei und klicke auf „✳ Kommentar für die KI“. Der Kommentar landet als `<!-- @ai zu „…“: … -->` in der Datei. „⧉ Prompt für n Kommentare kopieren“ legt einen Prompt in die Zwischenablage, der die Kommentare abarbeiten lässt. Den fügst du in deine laufende Sitzung ein, egal ob Claude Code, Codex, OpenCode oder ein anderes Werkzeug.
- **Prompts kopieren**: Auch an anderen Stellen kopiert PRSM fertige Prompts, statt selbst eine Sitzung zu starten: Rechtsklick auf eine Datei → „Prompt kopieren: „Schau dir das an““, das Kopiersymbol neben „Änderungen“ im Git-Bereich (committen lassen) und „⧉ Prompt kopieren: Commit erklären“ in den Commit-Details. Die Prompts enthalten vollständige Pfade, damit sie in jeder Sitzung funktionieren.
- **Git**: Branch, ↑/↓ gegenüber dem Server, geänderte Dateien mit Diff.
  - Der Verlauf ist ein echter Graph: Linien pro Branch, Merge-Punkte, Etiketten für Branch, Server-Branch (☁) und Tag.
  - Der aktuelle Branch leuchtet in der Projektfarbe.
  - Der große Verlauf (Uhr-Symbol) öffnet sich als Tab. Er enthält Filter, Avatare und Commit-Details mit den geänderten Dateien und ihrem Diff. Nicht committete Änderungen stehen oben.

## Starten

Requirements: Node.js (24 or newer) and Git. On Linux, `npm install` also needs a C++ compiler and Python 3, because it builds the terminal library node-pty there itself (Debian/Ubuntu: `sudo apt install build-essential python3`).

```powershell
cd C:\dev\cockpit
npm install          # lädt auch Electron (über den Proxy aus der npm-Konfiguration)
npm run build
npm start
```

The same on the Mac and on Linux, just in a folder like `~/dev/cockpit`.

Then, in PRSM via ⚙ (bottom left):

- Windows:
  - **Create shortcuts**: Start menu and desktop. To pin it to the taskbar: Start menu → PRSM → Pin to taskbar.
  - **Set up Explorer right-click**: “Open in PRSM” on every folder. On Windows 11 it is under “Show more options”. If PRSM is already open, the folder opens there as a project.
- Linux: **Add to application menu** creates `~/.local/share/applications/prsm.desktop`. PRSM then appears in the application menu, and in the file manager “Open with …” → PRSM opens a folder as a project.
- Mac: nothing of this yet. It needs an app bundle; until then PRSM starts with `npm start`.
- **Voice input setup**: downloads the speech model (see above).

You can also simply drag folders from Explorer, Finder or your file manager onto the window.

Shortcuts and the menu entry start the built version. So run `npm run build` after code changes.

## Entwickeln

```powershell
npm run dev        # mit Hot-Reload (Strg+R lädt neu, F12 öffnet die DevTools)
npm test           # typecheck, Markdown and shell tests, build and smoke test with screenshots (out/smoke)
```

On GitHub, `npm test` runs on every push on Windows, macOS and Linux (`.github/workflows/test.yml`); the screenshots are attached to the run as an artifact.

`scripts/check-shells.mjs` starts every installed shell without Electron and checks that it reports to PRSM what happens in it and that it loads the user's startup files: PowerShell and Git Bash on Windows, otherwise bash, zsh and pwsh. The smoke tests run with the shell PRSM starts anyway. With `$env:PRSM_SHELL = "bash"` you test the app with bash on Windows, i.e. the path macOS and Linux take.

Die Testfenster öffnen sich im Hintergrund, außerhalb des Bildschirms und ohne Fokus, damit sie nicht über deiner Arbeit aufpoppen. Mit `$env:PRSM_TEST_SHOW = "1"` siehst du ihnen zu.

`npm test` prüft auch die Spracheingabe (`scripts/smoke-stt.mjs`). Ist sie eingerichtet, spricht die Windows-Sprachausgabe einen deutschen Satz, PRSM bekommt ihn als Mikrofon, und der Test misst, wie schnell der Text im Terminal steht, einmal mit automatischer Wahl (Grafikkarte, falls vorhanden) und einmal erzwungen auf dem Prozessor. Sonst prüft er nur die Tastenlogik. `PRSM_STT_VARIANT=default` erzwingt den Prozessor, `PRSM_STT_DIR` einen anderen Modellordner.

`scripts/smoke-session.mjs` schließt PRSM wie am Feierabend, während noch ein Befehl läuft, und öffnet es wieder. Tabs, Kacheln, Ordner, Terminal-Inhalt und der vorgetippte Befehl müssen zurückkommen.

Aufbau:

- `src/main`: Electron main process: window, project list (`prsm-state.json` in the data folder; a list from the time PRSM was called “Cockpit” is taken over on first start), terminals via node-pty (ConPTY on Windows), files, Git, system integration (`desktop.ts`).
- `src/main/shells.ts` and `resources/shell`: which shell a terminal gets, and its startup scripts for PowerShell, bash and zsh. Via invisible OSC sequences (7777) the prompt reports the last command, whether it succeeded, and the current folder. On Enter the shell also reports the exact input line. Your own prompt and startup files are kept.
- `src/main/session.ts` und `src/renderer/src/session.ts`: Der Arbeitsstand für den nächsten Start und die Rückfrage beim Schließen. Den Inhalt von damals gibt die Shell beim Start selbst aus, weil ConPTY alles löscht, was vorher im Terminal stand.
- `src/main/stt.ts`, `src/main/stt-worker.ts` und `src/renderer/src/dictation.ts`: Die Spracheingabe. Die Oberfläche nimmt über ein AudioWorklet mit 16 kHz auf. Der Hauptprozess lädt das Modell herunter und startet die Erkennung in einem eigenen Prozess (Electron `utilityProcess`), damit ein abstürzender Grafiktreiber PRSM nicht mitreißt.
- `src/preload`: die schmale, typisierte Brücke (`window.prsm`).
- `src/renderer`: Oberfläche (Preact, xterm.js, marked und DOMPurify).

Hinweise:

- npm führt auf diesem Rechner die Install-Skripte von Paketen nicht aus. `scripts/fetch-electron.mjs` lädt Electron deshalb selbst nach.
- Es läuft immer nur eine PRSM-Instanz. Ein zweiter Start reicht den Ordner an das offene Fenster weiter.
