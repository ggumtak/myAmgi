// The editor shows a cleaned and browser-normalised copy of a stored field. This carries an
// edit of that copy back into the stored text, so that hidden code (style, script, event
// attributes) and the way the rest was written survive a small correction.

interface Token {
  text: string;
  key: string;
  tag?: 'open' | 'close';
  /** A whole element the editor never shows. */
  hidden?: boolean;
}

const NOT_SHOWN = new Set(['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'base',
  'link', 'meta', 'style', 'noscript', 'template', 'form']);
const NO_CONTENT = new Set(['frame', 'embed', 'base', 'link', 'meta']);
const TEXT_CONTENT = new Set(['script', 'style', 'iframe']);
const TOKEN = /<!--[\s\S]*?-->|<\/?[a-z](?:[^>"']|"[^"]*"|'[^']*')*>|&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);|&(?:amp|lt|gt|quot|nbsp)|\r\n|[\s\S]/giuy;
const LCS_LIMIT = 1_000_000;

const entities = new Map([['&amp;', '&'], ['&lt;', '<'], ['&gt;', '>'], ['&quot;', '"'], ['&nbsp;', '\u00a0']]);
function decode(entity: string): string {
  let char = entities.get(entity);
  if (char === undefined) {
    char = typeof DOMParser === 'undefined' ? entity
      : new DOMParser().parseFromString(entity, 'text/html').body.textContent || entity;
    entities.set(entity, char);
  }
  return char;
}

const tagName = (tag: string) => /^<\/?([^\s/>]+)/.exec(tag)![1].toLowerCase();

/** End of the element whose opening tag ends at `from`. */
function elementEnd(html: string, name: string, from: number): number {
  if (NO_CONTENT.has(name)) return from;
  const tags = new RegExp(`<(/?)${name}(?=[\\s/>])[^>]*>`, 'gi');
  tags.lastIndex = from;
  let depth = 1;
  for (let m = tags.exec(html); m; m = tags.exec(html)) {
    if (m[1]) depth--;
    else if (!TEXT_CONTENT.has(name) && name !== 'form') depth++;
    if (depth === 0) return tags.lastIndex;
  }
  return html.length;
}

function tokens(html: string): Token[] {
  const out: Token[] = [];
  for (let at = 0; at < html.length;) {
    TOKEN.lastIndex = at;
    let text = TOKEN.exec(html)![0];
    let token: Token;
    if (text.length > 2 && text[0] === '<' && text[1] !== '!') {
      const name = tagName(text);
      const close = text[1] === '/';
      if (!close && NOT_SHOWN.has(name)) {
        text = html.slice(at, elementEnd(html, name, at + text.length));
        token = { text, key: '', hidden: true };
      } else {
        token = { text, key: (close ? '</' : '<') + name, tag: close ? 'close' : 'open' };
      }
    } else {
      token = { text, key: text === '\r\n' ? '\n' : text.length > 2 && text[0] === '&' ? decode(text) : text };
    }
    out.push(token);
    at += text.length;
  }
  return out;
}

interface Aligned {
  /** Stored text of each shown token, '' where the parser added a tag. */
  raw: string[];
  /** Stored text in front of each shown token that is not shown. One more than `raw`. */
  before: string[];
}

function align(stored: Token[], shown: Token[]): Aligned | null {
  const raw: string[] = [], before: string[] = [];
  let at = 0, skipped = '';
  // The parser drops hidden elements, stray tags and blanks between table rows.
  const drops = (t: Token) => t.hidden || t.tag || !t.key.trim();
  for (const b of shown) {
    while (at < stored.length && stored[at].key !== b.key
      && (stored[at].hidden || (!b.tag && drops(stored[at])))) skipped += stored[at++].text;
    const same = stored[at]?.key === b.key;
    if (!same && !b.tag) return null;
    before.push(skipped);
    skipped = '';
    raw.push(same ? stored[at++].text : '');
  }
  for (; at < stored.length; at++) {
    if (!drops(stored[at])) return null;
    skipped += stored[at].text;
  }
  before.push(skipped);
  return { raw, before };
}

/** For each token of `b`, the index of the same token in `a`, or -1. */
function match(a: Token[], b: Token[]): number[] {
  const same = (i: number, j: number) => a[i].text === b[j].text;
  let from = 0, endA = a.length, endB = b.length;
  while (from < endA && from < endB && same(from, from)) from++;
  while (endA > from && endB > from && same(endA - 1, endB - 1)) { endA--; endB--; }
  const found = b.map((_, j) => j < from ? j : j >= endB ? endA + j - endB : -1);
  const rows = endA - from, cols = endB - from;
  if (rows && cols && rows * cols <= LCS_LIMIT) {
    const length = new Uint32Array((rows + 1) * (cols + 1));
    const cell = (i: number, j: number) => i * (cols + 1) + j;
    for (let i = rows - 1; i >= 0; i--) for (let j = cols - 1; j >= 0; j--) {
      length[cell(i, j)] = same(from + i, from + j) ? length[cell(i + 1, j + 1)] + 1
        : Math.max(length[cell(i + 1, j)], length[cell(i, j + 1)]);
    }
    for (let i = 0, j = 0; i < rows && j < cols;) {
      if (same(from + i, from + j)) found[from + j++] = from + i++;
      else if (length[cell(i + 1, j)] >= length[cell(i, j + 1)]) i++;
      else j++;
    }
  }
  return found;
}

/**
 * `stored` was shown as `shown` and edited to `edited`. Returns the stored text with the same
 * edit. `clean` turns stored text into what is shown, and checks the result.
 */
export function keepHtml(stored: string, shown: string, edited: string, clean: (html: string) => string): string {
  if (stored === shown) return edited;
  const old = tokens(stored), was = tokens(shown), now = tokens(edited);
  const aligned = align(old, was);
  if (aligned) {
    const { raw, before } = aligned;
    const found = match(was, now);
    const want = clean(edited);
    const front = (i: number) => i ? before[i] : '';
    // The second try writes out the end tags that were left to the parser.
    for (const spelled of [false, true]) {
      let out = '', at = 0;
      now.forEach((token, j) => {
        // Code that opens the field stays in front of text typed at the start.
        if (j === 0) out += before[0];
        if (found[j] < 0) { out += token.text; return; }
        while (at < found[j]) out += front(at++);
        out += front(at) + (raw[at] || (spelled ? was[at].text : ''));
        at++;
      });
      if (!now.length) out += before[0];
      while (at < before.length) out += front(at++);
      if (clean(out) === want) return out;
    }
  }
  // Too irregular to follow. Take the edit as shown and keep the hidden elements around it.
  const first = old.findIndex(t => !t.hidden);
  const hidden = (list: Token[]) => list.filter(t => t.hidden).map(t => t.text).join('');
  const around = hidden(old.slice(0, Math.max(first, 0))) + edited + hidden(old.slice(Math.max(first, 0)));
  // An element without an end would swallow the text typed after it.
  return first >= 0 && clean(around) === clean(edited) ? around : edited + hidden(old);
}

const REMEMBERED = 50;

/** Follows the stored text of one field while its shown copy is edited. */
export function fieldSource(clean: (html: string) => string, isEmpty: (html: string) => boolean) {
  let stored = '', shown = '', first = '';
  let known = new Map<string, string>();
  return {
    load(html: string, displayed: string) {
      stored = html;
      shown = first = displayed;
      known = new Map([[displayed, html]]);
    },
    edit(displayed: string): string {
      if (displayed !== shown) {
        // Undo can bring back text whose hidden parts were deleted with it.
        stored = known.get(displayed) ?? keepHtml(stored, shown, displayed, clean);
        shown = displayed;
        if (stored !== displayed) {
          known.set(displayed, stored);
          if (known.size > REMEMBERED) known.delete([...known.keys()][1]);
        }
      }
      // Clearing a field clears it. The hidden parts return if something is typed again.
      // A field that held only hidden parts looked empty from the start and keeps them.
      return displayed !== first && !isEmpty(first) && isEmpty(displayed) ? displayed : stored;
    },
  };
}
