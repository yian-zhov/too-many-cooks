// Reads the little of XML that a drawing needs. Anything else is refused and never skipped over. It knows nothing of what is allowed in a sticker.
export class StickerError extends Error {
  // `why` is one of WHYS in sticker-check.mjs; `what` is the piece of code at fault, short enough to show.
  constructor(why, what = "") {
    super(`${why}${what ? `: ${what}` : ""}`);
    this.why = why;
    this.what = what.slice(0, 40);
  }
}

const TOKEN = /<!--[\s\S]*?-->|<\/([A-Za-z][\w:.-]*)\s*>|<([A-Za-z][\w:.-]*)((?:\s+[A-Za-z_][\w:.-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|[^<]+/y;
const ATTRIBUTE = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const NAMED = new Map([["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["apos", "'"]]);
const MAX_DEPTH = 12;

function character(whole, name) {
  if (NAMED.has(name)) return NAMED.get(name);
  const code = /^#x[\da-f]{1,6}$/i.test(name) ? parseInt(name.slice(2), 16) : /^#\d{1,7}$/.test(name) ? Number(name.slice(1)) : NaN;
  if (!(code >= 0x20 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) throw new StickerError("not-allowed", whole);
  return String.fromCodePoint(code);
}
const decode = (text) => text.replace(/&([^;&\s]{0,10});?/g, character);

function attributes(text) {
  const found = [...text.matchAll(ATTRIBUTE)].map(([, name, a, b]) => [name, decode(a ?? b)]);
  if (new Set(found.map(([name]) => name)).size < found.length) throw new StickerError("unreadable");
  return found;
}

// A tree of { tag, attrs: [[name, value]], kids }, where a kid may also be a text.
export function parseSvg(text) {
  const top = { tag: null, attrs: [], kids: [] };
  const open = [top];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const at = TOKEN.lastIndex, token = TOKEN.exec(text);
    if (!token) {
      const odd = /^<[!?][\w[-]*/.exec(text.slice(at));
      throw odd ? new StickerError("not-allowed", odd[0]) : new StickerError("unreadable");
    }
    const [all, end, tag, attrs, closed] = token;
    if (all.startsWith("<!--")) continue;
    if (end) {
      if (open.length < 2 || open.pop().tag !== end) throw new StickerError("unreadable");
    } else if (tag) {
      const node = { tag, attrs: attributes(attrs), kids: [] };
      open.at(-1).kids.push(node);
      if (!closed) open.push(node);
      if (open.length > MAX_DEPTH) throw new StickerError("too-big");
    } else open.at(-1).kids.push(decode(all));
  }
  const roots = top.kids.filter((kid) => typeof kid !== "string" || kid.trim());
  if (open.length > 1 || roots.length !== 1 || typeof roots[0] === "string") throw new StickerError("unreadable");
  return roots[0];
}
