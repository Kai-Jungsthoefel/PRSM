# PRSM

**P**rojects · **R**epos · **S**hells · **M**arkdown. Gesprochen wie „Prism“: Ein Prisma fächert einen Lichtstrahl in Farben auf, PRSM fächert ein Fenster in deine Projekte auf.

Ein Fenster für alle Projekte: Terminals, gemerkte Befehle, Dateien und Git. Jedes Projekt hat seine eigene Farbe.

## Was es kann

- **Projekte**: Die Liste links zeigt unter „Offen“ die Projekte dieser Sitzung (Strg+1 … 9 wechselt) und unter „Zuletzt“ alle anderen. Titelleiste und Akzente nehmen die Farbe des aktiven Projekts an. Rechtsklick auf ein Projekt: umbenennen, Farbe, anheften, schließen.
- **Terminals im Fenster**: PowerShell-Tabs pro Projekt. Ein Tab zeigt an, ob gerade etwas läuft (grüner Puls) und ob Claude läuft (✳).
- **Bilder einfügen**: Liegt ein Screenshot in der Zwischenablage (z. B. vom Snipping Tool), legt Strg+V ihn als PNG unter `%TEMP%\prsm-bilder` ab und fügt den Pfad ein. Claude hängt das Bild dann an. Die Bilder werden nach einer Woche aufgeräumt.
- **Kacheln**: Ein Tab kann mehrere Terminals, Dateien oder den Git-Verlauf nebeneinander oder untereinander zeigen.
  - Strg+Umschalt+D teilt nach rechts, Strg+Umschalt+U nach unten. Dasselbe geht über die Knöpfe rechts in der Tableiste.
  - Einen Tab auf eine Kachel ziehen: Er dockt links, rechts, oben oder unten an. Verweilt man beim Ziehen kurz über einem anderen Tab, öffnet sich dieser.
  - Kacheln verschiebt man an ihrer Kopfzeile. Auf der Tableiste losgelassen, wird eine Kachel wieder ein eigener Tab.
  - Trenner ziehen ändert die Größe, Alt+Pfeiltasten wechselt zwischen den Kacheln.
- **Umbenennen**: Doppelklick auf einen Tab oder F2. Kacheln benennt man per Doppelklick auf ihre Kopfzeile um.
- **Befehle**: Alles, was du in einem Terminal eintippst, landet automatisch im Verlauf des Projekts, mit Ordner und Erfolg oder Fehler. Mit ☆ merkst du dir einen Befehl unter einem Namen. ▶ startet ihn in einem neuen Tab, ↵ im aktiven Terminal. Skripte aus der `package.json` werden automatisch angeboten.
- **Suche** (Strg+Umschalt+P): Projekte und gemerkte Befehle aller Projekte, z. B. „glimmis dev“ und Enter.
- **Dateien**: Dateibaum, ❯_ öffnet ein Terminal im jeweiligen Ordner. Markdown wird schön angezeigt und aktualisiert sich, wenn der Agent die Datei ändert.
- **Kommentare für Claude**: Markiere Text in einer Markdown-Datei und klicke auf „✳ Kommentar für Claude“. Der Kommentar landet als `<!-- @claude zu „…“: … -->` in der Datei. „✳ n Kommentare an Claude“ schickt die Bitte an eine laufende Claude-Sitzung (eingefügt, Enter schickt ab) oder startet eine neue.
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

Ordner lassen sich auch einfach aus dem Explorer auf das Fenster ziehen.

Die Verknüpfungen starten die gebaute Fassung. Nach Codeänderungen also `npm run build` ausführen.

## Entwickeln

```powershell
npm run dev        # mit Hot-Reload (Strg+R lädt neu, F12 öffnet die DevTools)
npm test           # Typprüfung, Markdown-Tests, Build und Rauchtest mit Screenshots (out/smoke)
```

Aufbau:

- `src/main`: Electron-Hauptprozess: Fenster, Projektliste (`%APPDATA%\prsm\prsm-state.json`; eine Liste aus der Zeit als „Cockpit“ wird beim ersten Start übernommen), Terminals über node-pty/ConPTY, Dateien, Git.
- `src/main/pty.ts`: Die PowerShell-Integration. Der Prompt meldet über unsichtbare OSC-Sequenzen (7777) den letzten Befehl, ob er erfolgreich war, und den aktuellen Ordner. Dein eigener Prompt aus `$PROFILE` bleibt erhalten.
- `src/preload`: die schmale, typisierte Brücke (`window.prsm`).
- `src/renderer`: Oberfläche (Preact, xterm.js, marked und DOMPurify).

Hinweise:

- npm führt auf diesem Rechner die Install-Skripte von Paketen nicht aus. `scripts/fetch-electron.mjs` lädt Electron deshalb selbst nach.
- Es läuft immer nur eine PRSM-Instanz. Ein zweiter Start reicht den Ordner an das offene Fenster weiter.
