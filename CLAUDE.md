# PRSM – Hinweise für KI-Agenten

PRSM (**P**rojects · **R**epos · **S**hells · **M**arkdown, gesprochen „Prism“) ist eine Electron-App für Windows: ein Fenster mit Terminals, gemerkten Befehlen, Dateien und Git für alle Projekte, jedes Projekt in seiner eigenen Farbe. Was sie für Nutzer kann, steht in der `README.md`.

## Kommentare in Markdown-Dateien

Ein HTML-Kommentar der Form `<!-- @ai … -->` ist ein Arbeitsauftrag an dich.

- `<!-- @ai zu „Zitat“: Auftrag -->` bezieht sich auf die zitierte Stelle. Der Kommentar steht direkt hinter dem Absatz, der Liste oder dem Codeblock, in dem das Zitat vorkommt. Das Zitat ist nach 80 Zeichen gekürzt.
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
  - `index.ts`: Fenster, alle IPC-Handler (`registerIpc`), Explorer-Menü und Verknüpfungen
  - `store.ts`: Projektliste in `%APPDATA%\prsm\prsm-state.json`; `normalizePath` macht aus Windows-Kurznamen (`C:\Users\ABCDEF~1\…`) lange Pfade
  - `pty.ts`: Terminals über node-pty/ConPTY. Der PowerShell-Prompt meldet per OSC 7777 den letzten Befehl, ob er erfolgreich war, und den Ordner; beim Enter meldet die Shell die genaue Eingabezeile (`run`). Die Umgebung der Terminals baut `shellEnv.ts`: ohne `NODE_ENV`, `npm_*`, `INIT_CWD` und die PATH-Einträge von `npm start`, außer der Nutzer hat sie dauerhaft gesetzt.
  - `session.ts`: Arbeitsstand in `%APPDATA%\prsm\prsm-session.json` und die Rückfrage vor dem Schließen (`guardClose`). Aufgeräumt wird erst in `will-quit`, nicht in `before-quit`: Bis dahin kann der Nutzer das Schließen noch abbrechen.
  - `files.ts`: Dateibaum, Lesen und Schreiben, Dateibeobachter, eingefügte Bilder
  - `stt.ts` und `stt-worker.ts`: Spracheingabe mit Parakeet über `@fugood/whisper.node`. `stt.ts` lädt das Modell (feste Prüfsumme) und startet `stt-worker.ts` als eigenen `utilityProcess`: Vulkan, auf dem Mac Metal, sonst CPU; nach einem Vulkan-Absturz dauerhaft CPU. `PRSM_STT_VARIANT=default` erzwingt die CPU, `PRSM_STT_DIR` einen anderen Modellordner.
  - `git.ts`: Git-Aufrufe
- `src/preload/index.ts`: die Brücke `window.prsm`
- `src/shared/types.ts`: gemeinsame Typen, darunter `PrsmApi`
- `src/renderer/src/`: Oberfläche mit Preact (nicht React)
  - `store.ts`: der zentrale Zustand und alle Aktionen. Komponenten lesen ihn mit `useStore()`. Wer den Zustand ändert, ruft danach `notify()` auf.
  - `terminals.ts`: xterm-Sitzungen, Einfügen, Erkennung laufender KI-Agenten (`isAgent`)
  - `dictation.ts`: Spracheingabe im Fenster: rechte Strg-Taste (Mac: rechte ⌥) bzw. 🎤, Aufnahme über `recorder-worklet.js` mit 16 kHz, Einfügen ins fokussierte Eingabefeld oder ins aktive Terminal, nie mit Enter
  - `layout.ts`: Kacheln eines Tabs als Baum
  - `session.ts`: Arbeitsstand für den nächsten Start sichern und wiederherstellen. Neue Felder in `Workspace` oder `Tab`, die einen Neustart überleben sollen, gehören hier mit hinein.
  - `markdown.ts`: Markdown in Blöcke zerlegen und `@ai`-Kommentare einfügen, zählen und entfernen
  - `components/`: die einzelnen Bereiche der Oberfläche

### Eine neue IPC-Funktion braucht vier Stellen

1. den Handler in `src/main/index.ts` (`registerIpc`)
2. den Typ in `PrsmApi` (`src/shared/types.ts`)
3. die Weiterleitung in `src/preload/index.ts`
4. den Aufruf im Renderer über `api` aus `./api`

## Tests

- `scripts/check-md.mjs` prüft `markdown.ts` ohne Electron.
- `scripts/smoke.mjs` startet die gebaute App mit Playwright und einem Testprojekt unter `%TEMP%`. Die Variable `PRSM_USER_DATA` gibt der App einen eigenen Datenordner, damit die echte Projektliste unberührt bleibt. Screenshots landen in `out/smoke/`. Nach Änderungen an der Oberfläche sieh sie dir an.
- Mit `PRSM_USER_DATA` öffnet PRSM sein Fenster im Hintergrund (außerhalb des Bildschirms, ohne Fokus und Taskleiste), damit Testläufe nicht über der Arbeit des Nutzers aufpoppen. `PRSM_TEST_SHOW=1` zeigt es zum Zuschauen.
- `scripts/smoke-session.mjs` schließt die App und startet sie mit demselben Datenordner neu. Er prüft, ob der Arbeitsstand zurückkommt.
- Neue Funktionen bekommen eine Prüfung im Rauchtest.
- Der Rauchtest benutzt die echte Zwischenablage. Nutze dafür `saveClipboard`, `restoreClipboard` und `copiedBy`, damit der Inhalt des Nutzers erhalten bleibt.

## Regeln und Fallstricke

- Oberfläche, Code-Kommentare, README und Testausgaben sind auf Deutsch. Commit-Nachrichten sind auf Englisch.
- TypeScript läuft streng (`noUnusedLocals`, `noUnusedParameters`, `noUncheckedIndexedAccess`). Ein unbenutzter Import bricht die Typprüfung.
- **KI-Funktionen sind werkzeugneutral.** PRSM startet keine KI-Sitzungen. Es kopiert fertige Prompts mit `copyPrompt` (`src/renderer/src/store.ts`), und der Nutzer fügt sie in seine laufende Sitzung ein, egal ob Claude Code, Codex, OpenCode oder etwas anderes. Prompts enthalten vollständige Pfade, weil die Sitzung in einem anderen Ordner laufen kann.
- **Electron 45:** Die Zwischenablage ist asynchron (`readText`, `has`, `read`, `write` mit `ClipboardItem`). `readImage` und `writeImage` gibt es nicht mehr.
- npm führt auf diesem Rechner keine Install-Skripte von Paketen aus. Electron lädt `scripts/fetch-electron.mjs` deshalb selbst nach.
- Es läuft immer nur eine PRSM-Instanz. Ein zweiter Start reicht den Ordner an das offene Fenster weiter.
- Die Git-Identität ist bewusst nur in diesem Repository gesetzt (`git config user.email`). Ändere sie nicht und trage keine Firmen-Adresse ein.
