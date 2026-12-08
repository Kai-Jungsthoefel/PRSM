import DOMPurify from 'dompurify';
import { marked, type Token, type TokensList } from 'marked';
import { joinPath, toFileUrl } from './paths';

export type MdBlock =
  | { kind: 'html'; html: string; start: number; end: number }
  | { kind: 'comment'; text: string; start: number; end: number };

/** Kommentare für die KI: <!-- @ai … --> */
const COMMENT_RE = /<!--\s*@ai\b([\s\S]*?)-->/g;
const COMMENT_START = /<!--\s*@ai\b/;

/** Prompt für eine laufende KI-Sitzung (egal welches Werkzeug), der die Kommentare einer Datei abarbeiten lässt. */
export function commentsPrompt(path: string): string {
  return `Please work through the comments of the form <!-- @ai … --> in ${path} and remove each comment once it is done.`;
}

let currentBaseDir = '';

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'IMG') {
    const src = node.getAttribute('src') ?? '';
    if (src && !/^(https?:|data:|ckfile:)/i.test(src)) {
      let rel = src;
      try {
        rel = decodeURI(src);
      } catch {
        // so lassen
      }
      node.setAttribute('src', toFileUrl(joinPath(currentBaseDir, rel)));
    }
  }
  if (node.tagName === 'INPUT') node.setAttribute('disabled', '');
});

function render(tokens: Token[], links: TokensList['links'], baseDir: string): string {
  currentBaseDir = baseDir;
  const list = Object.assign(tokens, { links }) as TokensList;
  return DOMPurify.sanitize(marked.parser(list, { gfm: true }));
}

/** YAML frontmatter at the very start (e.g. name and description of a SKILL.md) */
const FRONTMATTER_RE = /^﻿?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Zerlegt Markdown in Blöcke mit Position im Quelltext, damit Kommentare an der richtigen Stelle landen. */
export function parseBlocks(src: string, baseDir: string): MdBlock[] {
  const blocks: MdBlock[] = [];
  let pos = 0;
  // frontmatter as what it is, not as a heading (marked would read the closing --- as an underline)
  const front = FRONTMATTER_RE.exec(src);
  if (front) {
    const yaml = front[0].replace(/^﻿?---[ \t]*\r?\n/, '').replace(/\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n)?$/, '');
    blocks.push({ kind: 'html', html: `<pre class="md-frontmatter"><code>${escapeHtml(yaml)}</code></pre>`, start: 0, end: front[0].length });
    pos = front[0].length;
  }
  const tokens = marked.lexer(src.slice(pos), { gfm: true });
  for (const token of tokens) {
    let start = src.indexOf(token.raw, pos);
    if (start < 0) start = pos;
    const end = start + token.raw.length;
    pos = end;
    if (token.type === 'space') continue;
    if (token.type === 'html' && COMMENT_START.test(token.raw)) {
      COMMENT_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = COMMENT_RE.exec(token.raw))) {
        blocks.push({
          kind: 'comment',
          text: (m[1] ?? '').trim().replace(/^:\s*/, ''),
          start: start + m.index,
          end: start + m.index + m[0].length,
        });
      }
      continue;
    }
    blocks.push({ kind: 'html', html: render([token], tokens.links, baseDir), start, end });
  }
  return blocks;
}

export function countComments(src: string): number {
  return (src.match(COMMENT_RE) ?? []).length;
}

/** Fügt einen Kommentar für die KI als HTML-Kommentar hinter dem Block ein. */
export function insertComment(src: string, at: number, quote: string, text: string): string {
  const clean = text.replace(/-->/g, '-- >').trim();
  const q = quote.replace(/\s+/g, ' ').replace(/-->/g, '-- >').trim();
  const shortQuote = q.length > 80 ? q.slice(0, 77) + '…' : q;
  const comment = shortQuote ? `<!-- @ai on "${shortQuote}": ${clean} -->` : `<!-- @ai: ${clean} -->`;
  const before = src.slice(0, at);
  const after = src.slice(at);
  // Genau eine Leerzeile vor und nach dem Kommentar, egal wie viele schon da sind
  const trailing = /\n*$/.exec(before)![0].length;
  const leading = /^\n*/.exec(after)![0].length;
  const pre = before.length === 0 ? '' : '\n'.repeat(Math.max(0, 2 - trailing));
  const post = after.length === 0 ? '\n' : '\n'.repeat(Math.max(0, 2 - leading));
  return before + pre + comment + post + after;
}

export function removeRange(src: string, start: number, end: number): string {
  const before = src.slice(0, start).replace(/\n+$/, '');
  const after = src.slice(end).replace(/^\n+/, '');
  if (!before) return after;
  if (!after) return before + '\n';
  return before + '\n\n' + after;
}
