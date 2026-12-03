# PRSM

**P**rojects · **R**epos · **S**hells · **M**arkdown. Gesprochen wie „Prism“: Ein Prisma fächert einen Lichtstrahl in Farben auf, PRSM fächert ein Fenster in deine Projekte auf.

Ein Fenster für alle Projekte: Terminals, gemerkte Befehle, Dateien und Git. Jedes Projekt hat seine eigene Farbe.

## Was es kann

- **Projekte**: Die Liste links zeigt unter „Offen“ die Projekte dieser Sitzung (Strg+1 … 9 wechselt) und unter „Zuletzt“ alle anderen. Titelleiste und Akzente nehmen die Farbe des aktiven Projekts an. Rechtsklick auf ein Projekt: umbenennen, Farbe, anheften, schließen.
- **Am nächsten Tag weitermachen**: Abends einfach schließen. Beim nächsten Start ist alles wieder da: offene Projekte, Tabs mit ihren Namen, Kacheln, Dateien, die Seitenleiste.
  - Jedes Terminal startet im Ordner, in dem es zuletzt war. Der Inhalt von damals (bis 2000 Zeilen) steht abgeblendet über dem neuen Prompt, mit einer Trennlinie „Stand vom …“.
  - Was beim Schließen noch lief (z. B. `claude` oder `npm run dev`), steht wieder in der Eingabezeile, läuft aber erst, wenn du Enter drückst.
  - Läuft beim Schließen noch etwas, fragt PRSM vorher nach.
  - Gespeichert wird in `%APPDATA%\prsm\prsm-session.json`. Den Aufbau sichert PRSM laufend, damit auch ein Absturz nichts kostet. Den Terminal-Inhalt sichert es nur beim Schließen; die Datei enthält ihn bis zum nächsten Start, danach nur noch den Aufbau.
- **Terminals im Fenster**: PowerShell-Tabs pro Projekt. Ein Tab zeigt an, ob gerade etwas läuft (grüner Puls) und ob ein KI-Agent läuft (✳: Claude Code, Codex, OpenCode, Copilot, Gemini oder Aider). Die Terminals bekommen deine normale Umgebung, auch wenn PRSM über `npm start` läuft: `NODE_ENV`, die `npm_*`-Variablen und PRSMs `node_modules\.bin` im PATH erben sie nicht. Sonst würde `npm install` dort die devDependencies weglassen. Was du selbst dauerhaft gesetzt hast, bleibt.
- **Bilder einfügen**: Liegt ein Screenshot in der Zwischenablage (z. B. vom Snipping Tool), legt Strg+V ihn als PNG unter `%TEMP%\prsm-bilder` ab und fügt den Pfad ein. Claude hängt das Bild dann an. Die Bilder werden nach einer Woche aufgeräumt.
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
  - Trenner ziehen ändert die Größe, Alt+Pfeiltasten wechselt zwischen den Kacheln.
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

```powershell
cd C:\dev\cockpit
npm install          # lädt auch Electron (über den Proxy aus der npm-Konfiguration)
npm run build
npm start
```

Danach in PRSM über ⚙ (unten links):

- **Verknüpfungen anlegen**: Startmenü und Desktop. Zum Anheften an die Taskleiste: Startmenü → PRSM → An Taskleiste anheften.
- **Explorer-Rechtsklick einrichten**: „In PRSM öffnen“ auf jedem Ordner. Unter Windows 11 steht es unter „Weitere Optionen anzeigen“. Ist PRSM schon offen, wird der Ordner dort als Projekt geöffnet.
- **Spracheingabe einrichten**: lädt das Sprachmodell (siehe oben).

Ordner lassen sich auch einfach aus dem Explorer auf das Fenster ziehen.

Die Verknüpfungen starten die gebaute Fassung. Nach Codeänderungen also `npm run build` ausführen.

## Entwickeln

```powershell
npm run dev        # mit Hot-Reload (Strg+R lädt neu, F12 öffnet die DevTools)
npm test           # Typprüfung, Markdown-Tests, Build und Rauchtest mit Screenshots (out/smoke)
```

Die Testfenster öffnen sich im Hintergrund, außerhalb des Bildschirms und ohne Fokus, damit sie nicht über deiner Arbeit aufpoppen. Mit `$env:PRSM_TEST_SHOW = "1"` siehst du ihnen zu.

`npm test` prüft auch die Spracheingabe (`scripts/smoke-stt.mjs`). Ist sie eingerichtet, spricht die Windows-Sprachausgabe einen deutschen Satz, PRSM bekommt ihn als Mikrofon, und der Test misst, wie schnell der Text im Terminal steht, einmal mit automatischer Wahl (Grafikkarte, falls vorhanden) und einmal erzwungen auf dem Prozessor. Sonst prüft er nur die Tastenlogik. `PRSM_STT_VARIANT=default` erzwingt den Prozessor, `PRSM_STT_DIR` einen anderen Modellordner.

`scripts/smoke-session.mjs` schließt PRSM wie am Feierabend, während noch ein Befehl läuft, und öffnet es wieder. Tabs, Kacheln, Ordner, Terminal-Inhalt und der vorgetippte Befehl müssen zurückkommen.

Aufbau:

- `src/main`: Electron-Hauptprozess: Fenster, Projektliste (`%APPDATA%\prsm\prsm-state.json`; eine Liste aus der Zeit als „Cockpit“ wird beim ersten Start übernommen), Terminals über node-pty/ConPTY, Dateien, Git.
- `src/main/pty.ts`: Die PowerShell-Integration. Der Prompt meldet über unsichtbare OSC-Sequenzen (7777) den letzten Befehl, ob er erfolgreich war, und den aktuellen Ordner. Beim Enter meldet die Shell außerdem die genaue Eingabezeile. Dein eigener Prompt aus `$PROFILE` bleibt erhalten.
- `src/main/session.ts` und `src/renderer/src/session.ts`: Der Arbeitsstand für den nächsten Start und die Rückfrage beim Schließen. Den Inhalt von damals gibt die Shell beim Start selbst aus, weil ConPTY alles löscht, was vorher im Terminal stand.
- `src/main/stt.ts`, `src/main/stt-worker.ts` und `src/renderer/src/dictation.ts`: Die Spracheingabe. Die Oberfläche nimmt über ein AudioWorklet mit 16 kHz auf. Der Hauptprozess lädt das Modell herunter und startet die Erkennung in einem eigenen Prozess (Electron `utilityProcess`), damit ein abstürzender Grafiktreiber PRSM nicht mitreißt.
- `src/preload`: die schmale, typisierte Brücke (`window.prsm`).
- `src/renderer`: Oberfläche (Preact, xterm.js, marked und DOMPurify).

Hinweise:

- npm führt auf diesem Rechner die Install-Skripte von Paketen nicht aus. `scripts/fetch-electron.mjs` lädt Electron deshalb selbst nach.
- Es läuft immer nur eine PRSM-Instanz. Ein zweiter Start reicht den Ordner an das offene Fenster weiter.
