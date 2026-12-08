// Prüft das Einfügen und Entfernen von KI-Kommentaren an einigen Beispielen.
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

const src = 'Absatz eins.\n\n<!-- @ai: alt -->\n\n## Titel\n';
expect('Kommentar zwischen Blöcken', md.insertComment(src, 'Absatz eins.'.length, 'eins', 'neu'),
  'Absatz eins.\n\n<!-- @ai on "eins": neu -->\n\n<!-- @ai: alt -->\n\n## Titel\n');
expect('Kommentar am Dateiende', md.insertComment('Text\n', 5, '', 'ende'), 'Text\n\n<!-- @ai: ende -->\n');
expect('Kommentar ohne Zeilenumbruch am Ende', md.insertComment('Text', 4, '', 'x'), 'Text\n\n<!-- @ai: x -->\n');
expect('--> im Text wird entschärft', md.insertComment('A', 1, '', 'a --> b'), 'A\n\n<!-- @ai: a -- > b -->\n');
const withComment = 'A\n\n<!-- @ai: x -->\n\nB\n';
const start = withComment.indexOf('<!--');
expect('Kommentar entfernen', md.removeRange(withComment, start, withComment.indexOf('-->') + 3), 'A\n\nB\n');
expect('Kommentare zählen', md.countComments(withComment + '<!-- @ai on "y": z -->'), 2);
expect('Kommentare werden als Kommentar angezeigt, andere HTML-Kommentare nicht',
  md.parseBlocks('A\n\n<!-- @ai: eins -->\n\n<!-- nur eine Notiz -->\n\n<!-- @ai on "A": zwei -->\n\n<!-- @ai zu „B“: alt -->\n', '').filter((b) => b.kind === 'comment').map((b) => b.text).join(' | '),
  'eins | on "A": zwei | zu „B“: alt');
const skill = md.parseBlocks('---\nname: review-ui\ndescription: Checks <UI> changes.\n---\n\n# Review UI\n\nText.\n', '');
expect('Frontmatter is a block of its own, not a heading', skill.map((b) => b.html.trim().replace(/\n/g, ' ')).join(' | '),
  '<pre class="md-frontmatter"><code>name: review-ui description: Checks &lt;UI&gt; changes.</code></pre> | <h1>Review UI</h1> | <p>Text.</p>');
expect('Frontmatter block ends after its closing line', `${skill[0].start}-${skill[0].end}`, '0-58');
expect('Prompt nennt Form und Pfad', md.commentsPrompt('C:\\p\\plan.md'),
  'Please work through the comments of the form <!-- @ai … --> in C:\\p\\plan.md and remove each comment once it is done.');

process.exit(failed ? 1 : 0);
