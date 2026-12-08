# PRSM – Hinweise für KI-Agenten

PRSM (**P**rojects · **R**epos · **S**hells · **M**arkdown, gesprochen „Prism“) ist eine Electron-App für Windows, macOS und Linux: ein Fenster mit Terminals, gemerkten Befehlen, Dateien und Git für alle Projekte, jedes Projekt in seiner eigenen Farbe. Was sie für Nutzer kann, steht in der `README.md`.

## Kommentare in Markdown-Dateien

Ein HTML-Kommentar der Form `<!-- @ai … -->` ist ein Arbeitsauftrag an dich.

- `<!-- @ai on "Zitat": Auftrag -->` bezieht sich auf die zitierte Stelle (ältere Kommentare haben die Form `<!-- @ai zu „Zitat“: Auftrag -->`). Der Kommentar steht direkt hinter dem Absatz, der Liste oder dem Codeblock, in dem das Zitat vorkommt. Das Zitat ist nach 80 Zeichen gekürzt.
- `<!-- @ai: Auftrag -->` ohne Zitat gilt für die ganze Datei.
- Erledige den Auftrag und entferne danach den Kommentar samt der Leerzeile davor oder dahinter. Ist ein Auftrag unklar, lass den Kommentar stehen und frag nach.

## Befehle

```powershell
npm run dev        # mit Hot-Reload
npm run build      # nötig, bevor Verknüpfungen und Explorer-Menü die Änderung sehen
npm test           # Typprüfung, Markdown-Tests, Build und Rauchtests
npm run typecheck  # nur die Typprüfung
```

`npm test` muss vor jedem Commit grün sein.

## Aufbau

- `src/main/`: Electron-Hauptprozess
  - `index.ts`: Fenster und alle IPC-Handler (`registerIpc`)
  - `desktop.ts`: Einbindung ins System: Symbol, Explorer-Menü und Verknüpfungen (Windows), Eintrag im Anwendungsmenü (Linux), Menüleiste (macOS; ohne das Menü „Bearbeiten“ gehen Cmd+C/V in Eingabefeldern nicht)
  - `store.ts`: Projektliste in `prsm-state.json` im Datenordner (`%APPDATA%\prsm`, `~/Library/Application Support/prsm`, `~/.config/prsm`); `normalizePath` macht aus Windows-Kurznamen (`C:\Users\ABCDEF~1\…`) lange Pfade, `samePath` vergleicht nur unter Linux mit Groß- und Kleinschreibung
  - `pty.ts`: Terminals über node-pty (unter Windows ConPTY). Welche Shell ein Terminal bekommt und wie sie startet, steht in `shells.ts`: Windows PowerShell 7 bzw. Windows PowerShell, sonst `$SHELL`, wenn es bash, zsh oder pwsh ist; `PRSM_SHELL` wählt eine andere (unter Windows `PRSM_SHELL=bash` für Git Bash). Die Startskripte liegen in `resources/shell` (`prsm.ps1`, `bash/prsm.bash`, `zsh/.zshrc` usw., immer LF). Sie laden die Startdateien des Nutzers und melden per OSC 7777 den letzten Befehl und ob er erfolgreich war (`cmd`: „1“/„0“, Zeilenumbruch, Befehl), den Ordner (`prompt`), den Beginn der Eingabezeile (`input`) und beim Enter die genaue Eingabezeile (`run`). Die Umgebung der Terminals baut `shellEnv.ts`: ohne `NODE_ENV`, `npm_*`, `INIT_CWD` und die PATH-Einträge von `npm start`, außer der Nutzer hat sie dauerhaft gesetzt; außerhalb von Windows mit `LANG` und `COLORTERM`.
  - `session.ts`: Arbeitsstand in `prsm-session.json` im Datenordner und die Rückfrage vor dem Schließen (`guardClose`). Aufgeräumt wird erst in `will-quit`, nicht in `before-quit`: Bis dahin kann der Nutzer das Schließen noch abbrechen.
  - `files.ts`: Dateibaum, Lesen und Schreiben, Dateibeobachter, eingefügte Bilder
  - `stt.ts` und `stt-worker.ts`: Spracheingabe mit Parakeet über `@fugood/whisper.node`. `stt.ts` lädt das Modell (feste Prüfsumme) und startet `stt-worker.ts` als eigenen `utilityProcess`: Vulkan, auf dem Mac Metal, sonst CPU; nach einem Vulkan-Absturz dauerhaft CPU. `PRSM_STT_VARIANT=default` erzwingt die CPU, `PRSM_STT_DIR` einen anderen Modellordner.
  - `git.ts`: Git-Aufrufe
  - `control.ts`: Steuer-Server für Agenten in den Terminals: HTTP über eine Named Pipe (Windows) bzw. einen Unix-Socket in einem Ordner nur für den Nutzer, nie ein TCP-Port, dazu ein Token. Jedes Terminal bekommt `PRSM_IPC`, `PRSM_TOKEN`, `PRSM_TERMINAL` (seine ID), `PRSM_NODE`, `PRSM_CLI` und `resources/bin` vorn im PATH. Anfragen gehen als `control:request` an `renderer/src/control.ts`.
  - `cli.ts`: der Befehl `prsm` für Agenten und mit `prsm mcp` dieselben Funktionen als MCP-Server (stdio, ohne SDK). Reines Node ohne Electron, gebaut nach `out/main/cli.js`. `resources/bin/prsm` (sh) und `prsm.cmd` starten es mit PRSMs Electron als Node, in PowerShell eine Funktion aus `prsm.ps1`, die die Argumente als JSON in `PRSM_ARGS` übergibt (über eine Batch-Datei gingen Anführungszeichen kaputt). Außerhalb von PRSM meldet der MCP-Server keine Tools.
  - `skills.ts`: die Skill-Bibliothek in `skills` im Datenordner: Skills anzeigen, anlegen, importieren und als Kopie in die Zielordner eines Projekts legen (Standard `.claude/skills`, einstellbar in `prsm-skills.json`). Ob die Kopie im Projekt noch der Bibliothek entspricht, entscheidet der Inhalt aller Dateien (ohne Unterschied bei Zeilenenden).
  - `views.ts`: HTML-Ansicht über `prsm-view://`: ein Host je Seite (aus dem Pfad, daher bleiben Origin und `localStorage`), Wurzel ist der Projektordner. Liest jede Anfrage frisch, beobachtet die Ordner der geladenen Dateien und meldet `view:changed`. Jede HTML-Seite bekommt zuerst `/__prsm__/bridge.js`: `prsm.save/load`, Downloads neben die Seite, PRSMs Kürzel, Scroll-Position, CSS-Variablen `--prsm-*`. Referer gibt es im eigenen Protokoll nicht, deshalb der Host je Seite. Für Agenten: Konsolenfehler und fehlende Dateien je Seite seit dem letzten Laden (`problems`, gesammelt über `console-message` des Fensters) und Screenshots (`capture`) in einem nie gezeigten Offscreen-Fenster mit eigenem Preload `src/preload/view.ts`, das `window.prsm` nur lesen lässt.
- `src/preload/index.ts`: die Brücke `window.prsm`
- `src/shared/types.ts`: gemeinsame Typen, darunter `PrsmApi`
- `src/renderer/src/`: Oberfläche mit Preact (nicht React)
  - `store.ts`: der zentrale Zustand und alle Aktionen. Komponenten lesen ihn mit `useStore()`. Wer den Zustand ändert, ruft danach `notify()` auf.
  - `terminals.ts`: xterm-Sitzungen, Einfügen, Erkennung laufender KI-Agenten (`isAgent`); `commandIn` baut „erst in den Ordner, dann der Befehl“ für die Shell des Terminals
  - `platform.ts`: das Betriebssystem im Renderer, `isMod` (Strg bzw. ⌘), `keys('Mod+Shift+P')` für Kürzel-Beschriftungen („Ctrl+Shift+P“ bzw. „⇧⌘P“), `FILE_MANAGER` (Explorer, Finder, file manager)
  - `paths.ts`: Pfade je System (`\` unter Windows, sonst `/`); `pathKey` zum Vergleichen
  - `dictation.ts`: Spracheingabe im Fenster: rechte Strg-Taste (Mac: rechte ⌥) bzw. 🎤, Aufnahme über `recorder-worklet.js` mit 16 kHz, Einfügen ins fokussierte Eingabefeld oder ins aktive Terminal, nie mit Enter
  - `layout.ts`: Kacheln eines Tabs als Baum
  - `session.ts`: Arbeitsstand für den nächsten Start sichern und wiederherstellen. Neue Felder in `Workspace` oder `Tab`, die einen Neustart überleben sollen, gehören hier mit hinein.
  - `markdown.ts`: Markdown in Blöcke zerlegen und `@ai`-Kommentare einfügen, zählen und entfernen
  - Wartet ein Programm im Terminal auf den Nutzer (Glocke, OSC 9/777, `prsm notify`, oder ein Agent wird nach Arbeit still: `trackOutput` in `terminals.ts`), setzt `needsUser` in `store.ts` `TerminalSession.waiting`, den Punkt am Tab und das ✳ am Projekt und benachrichtigt (Toast, im Hintergrund über den Desktop). Hinsehen löscht es (`seen`). Tests zeigen keine Desktop-Benachrichtigungen, sondern sammeln sie in `globalThis.prsmTestNotifications` im Hauptprozess.
  - `components/SkillsPanel.tsx`: die Skill-Bibliothek in der Seitenleiste
  - `control.ts`: führt die Anfragen der Agenten aus. Der Aufrufer (`caller`) bestimmt das Projekt. Lesen dürfen Agenten jedes Terminal des Projekts; tippen, stoppen und schließen nur in Terminals, die ein Agent geöffnet hat (`openedBy`). Neue Tabs öffnen ohne Fokus mit Punkt (`Tab.attention`), siehe `placeView` in `store.ts`.
  - `components/WebView.tsx`: die HTML-Ansicht (Kachelart `web`), ein Iframe mit `sandbox`, nimmt die Nachrichten des Brückenskripts entgegen
  - `components/`: die einzelnen Bereiche der Oberfläche
- `resources/agent/skills/prsm/SKILL.md`: Skill für Agenten (Agent-Skills-Format). „Connect AI agents…“ im ⚙-Menü kopiert einen Prompt, mit dem sich der Agent MCP-Server und Skill selbst einrichtet.

### Eine neue Agenten-Funktion

1. den Handler in `src/renderer/src/control.ts`
2. das Tool in `TOOLS` in `src/main/cli.ts` (MCP-Name, Beschreibung, Parameter, Textausgabe), die Befehlszeile in `toolFor` und `HELP`
3. die Skill und die README

### Eine neue IPC-Funktion braucht vier Stellen

1. den Handler in `src/main/index.ts` (`registerIpc`)
2. den Typ in `PrsmApi` (`src/shared/types.ts`)
3. die Weiterleitung in `src/preload/index.ts`
4. den Aufruf im Renderer über `api` aus `./api`

## Tests

- `scripts/check-md.mjs` prüft `markdown.ts` ohne Electron.
- `scripts/check-shells.mjs` startet jede vorhandene Shell über node-pty ohne Electron, mit eigenem Home-Ordner, und prüft die OSC-Meldungen, den Inhalt vom letzten Mal und das Laden der Startdateien. Unter Windows PowerShell und Git Bash, sonst bash, zsh und pwsh. Änderungen an `resources/shell` immer damit prüfen.
- `scripts/smoke-lib.mjs` enthält, was die Rauchtests je System brauchen: Electron-Pfad, `MOD`, Shell-Befehle (`sumCommand`, `sleepCommand` …) und `waitPrompt`. Tippen die Tests etwas ins Terminal, dann über diese Helfer, nicht als PowerShell-Befehl. `PRSM_SHELL=bash node scripts/smoke.mjs` prüft unter Windows den bash-Weg der App.
- `.github/workflows/test.yml` führt `npm test` unter Windows, macOS und Linux aus.
- `scripts/smoke.mjs` startet die gebaute App mit Playwright und einem Testprojekt unter `%TEMP%`. Die Variable `PRSM_USER_DATA` gibt der App einen eigenen Datenordner, damit die echte Projektliste unberührt bleibt. Screenshots landen in `out/smoke/`. Nach Änderungen an der Oberfläche sieh sie dir an.
- Mit `PRSM_USER_DATA` öffnet PRSM sein Fenster im Hintergrund (außerhalb des Bildschirms, ohne Fokus und Taskleiste), damit Testläufe nicht über der Arbeit des Nutzers aufpoppen. `PRSM_TEST_SHOW=1` zeigt es zum Zuschauen.
- `scripts/smoke-session.mjs` schließt die App und startet sie mit demselben Datenordner neu. Er prüft, ob der Arbeitsstand zurückkommt.
- Neue Funktionen bekommen eine Prüfung im Rauchtest.
- Der Rauchtest prüft auch die Agenten-Funktionen: Er tippt `prsm …` über `prsmCommand` (`smoke-lib.mjs`) ins Terminal, öffnet eine Seite und ändert ihre Dateien, macht einen Screenshot, und eine kleine Probe spricht den MCP-Server an. Für „Agent wartet“ gibt er sich mit `functionCommand` als `claude` aus (`fake-agent.mjs`), dazu Glocke (`bellCommand`) und `prsm notify`. Danach die Skill-Bibliothek.
- Der Rauchtest benutzt die echte Zwischenablage. Nutze dafür `saveClipboard`, `restoreClipboard` und `copiedBy`, damit der Inhalt des Nutzers erhalten bleibt.

## Regeln und Fallstricke

- Oberfläche, README, kopierte Prompts und Commit-Nachrichten sind auf Englisch. Neue Code-Kommentare und Testausgaben auch; bestehende deutsche dürfen bleiben.
- **Drei Systeme:** Kürzel nie mit `e.ctrlKey` prüfen, sondern mit `isMod(e)`, und Beschriftungen über `keys(…)` statt „Ctrl+…“. Pfade nicht mit `toLowerCase()` vergleichen, sondern über `pathKey`, und nicht an `\` trennen, sondern `SEP`, `dirName` und `joinPath` nehmen. Electron-Methoden, die es nur unter Windows und Linux gibt (`setMenu`, `setTitleBarOverlay`, `setAppUserModelId`), nur dort aufrufen.
- TypeScript läuft streng (`noUnusedLocals`, `noUnusedParameters`, `noUncheckedIndexedAccess`). Ein unbenutzter Import bricht die Typprüfung.
- **KI-Funktionen sind werkzeugneutral.** PRSM startet keine KI-Sitzungen. Es kopiert fertige Prompts mit `copyPrompt` (`src/renderer/src/store.ts`), und der Nutzer fügt sie in seine laufende Sitzung ein, egal ob Claude Code, Codex, OpenCode oder etwas anderes. Prompts enthalten vollständige Pfade, weil die Sitzung in einem anderen Ordner laufen kann.
- **`electron.exe` ist ein GUI-Programm:** PowerShell wartet mit `&` nicht darauf, bis es fertig ist, und liefert keinen Exit-Code. Die Funktion `prsm` in `prsm.ps1` leitet die Ausgabe deshalb durch eine Pipe (dann wartet PowerShell) und liest sie als UTF-8. Batch-Dateien und bash warten von selbst.
- **Electron 45:** Die Zwischenablage ist asynchron (`readText`, `has`, `read`, `write` mit `ClipboardItem`). `readImage` und `writeImage` gibt es nicht mehr.
- npm führt nicht überall die Install-Skripte von Paketen aus. Electron lädt `scripts/fetch-electron.mjs` deshalb selbst nach.
- Es läuft immer nur eine PRSM-Instanz. Ein zweiter Start reicht den Ordner an das offene Fenster weiter.
- Das Repository ist öffentlich (MIT). Keine Secrets, internen Namen oder Pfade vom eigenen Rechner einchecken.
- Die Git-Identität ist bewusst nur in diesem Repository gesetzt (`git config user.email`, die noreply-Adresse von GitHub). Ändere sie nicht und trage keine andere Adresse ein.
