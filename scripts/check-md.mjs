// Prüft das Einfügen und Entfernen von Claude-Kommentaren an einigen Beispielen.
//   node scripts/check-md.mjs
import { build } from 'vite';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// im Projekt bauen, damit "marked" aus node_modules gefunden wird
mkdirSync(join(root, 'out'), { recursive: true });
const out = mkdtempSync(join(root, 'out', 'check-md-'));
await build({
  logLevel: 'silent',
  configFile: false,
  build: {
    ssr: true,
    outDir: out,
    lib: { entry: join(root, 'src/renderer/src/markdown.ts'), formats: ['es'], fileName: 'markdown' },
    rollupOptions: { external: ['marked'] },
  },
  ssr: { noExternal: [] },
  resolve: { alias: { dompurify: join(root, 'scripts', 'stub-dompurify.mjs') } },
});
const built = readdirSync(out).find((f) => /^markdown\.(m?js)$/.test(f));
const md = await import(pathToFileURL(join(out, built)).href);
rmSync(out, { recursive: true, force: true });

let failed = 0;
const expect = (label, actual, wanted) => {
  const ok = actual === wanted;
  if (!ok) failed++;
  console.log((ok ? 'OK     ' : 'FEHLER ') + label + (ok ? '' : `\n  erwartet: ${JSON.stringify(wanted)}\n  bekommen: ${JSON.stringify(actual)}`));
};

const src = 'Absatz eins.\n\n<!-- @claude: alt -->\n\n## Titel\n';
expect('Kommentar zwischen Blöcken', md.insertComment(src, 'Absatz eins.'.length, 'eins', 'neu'),
  'Absatz eins.\n\n<!-- @claude zu „eins“: neu -->\n\n<!-- @claude: alt -->\n\n## Titel\n');
expect('Kommentar am Dateiende', md.insertComment('Text\n', 5, '', 'ende'), 'Text\n\n<!-- @claude: ende -->\n');
expect('Kommentar ohne Zeilenumbruch am Ende', md.insertComment('Text', 4, '', 'x'), 'Text\n\n<!-- @claude: x -->\n');
expect('--> im Text wird entschärft', md.insertComment('A', 1, '', 'a --> b'), 'A\n\n<!-- @claude: a -- > b -->\n');
const withComment = 'A\n\n<!-- @claude: x -->\n\nB\n';
const start = withComment.indexOf('<!--');
expect('Kommentar entfernen', md.removeRange(withComment, start, withComment.indexOf('-->') + 3), 'A\n\nB\n');
expect('Kommentare zählen', md.countComments(withComment + '<!-- @claude zu „y“: z -->'), 2);

process.exit(failed ? 1 : 0);
