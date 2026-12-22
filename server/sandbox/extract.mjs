// Takes <script type="server"> and <script type="check"> out of a piece's HTML, so that neither goes out with it.
const NEXT = /<!--|<script(?=[\s/>])/gi;
const TAG = /<script(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/iy;
const END = /<\/script(?=[\s/>])[^>]*>/gi;
const COMMENT_END = /--!?>/g;
const ATTRIBUTE = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

function typeOf(tag) {
  for (const [, name, ...values] of tag.slice("<script".length, -1).matchAll(ATTRIBUTE)) {
    if (name.toLowerCase() === "type") return values.find((v) => v !== undefined)?.trim().toLowerCase();
  }
  return undefined;
}

const find = (pattern, text, from) => {
  pattern.lastIndex = from;
  return pattern.exec(text);
};

// Every script, as { from, to, code, server }. Reads the way a browser does: a script inside a comment or inside
// another script is only text, and whatever is not closed goes on to the end.
function* scripts(html) {
  let at = 0;
  for (let next; (next = find(NEXT, html, at));) {
    if (next[0] === "<!--") {
      const end = find(COMMENT_END, html, next.index + 2);
      if (!end) return;
      at = end.index + end[0].length;
      continue;
    }
    const tag = find(TAG, html, next.index)?.[0];
    if (!tag) { // A browser drops a tag that never ends, with all that follows.
      yield { from: next.index, to: html.length, code: null, type: undefined };
      return;
    }
    const start = next.index + tag.length;
    const end = find(END, html, start);
    at = end ? end.index + end[0].length : html.length;
    yield { from: next.index, to: at, code: html.slice(start, end?.index), type: typeOf(tag) };
  }
}

const OURS = ["server", "check"]; // Neither is for the page.

// Resolves to the HTML for browsers, the server code, and the check the model wrote for its change.
export function takeServerCode(html) {
  const kept = [], codes = { server: [], check: [] };
  let from = 0;
  for (const script of scripts(html)) {
    const ours = OURS.includes(script.type);
    if (script.code !== null && !ours) continue;
    if (ours) codes[script.type].push(script.code);
    kept.push(html.slice(from, script.from));
    from = script.to;
  }
  return { html: [...kept, html.slice(from)].join(""), code: codes.server.join("\n"), check: codes.check.join("\n").trim() };
}

// The code of every script a browser would run.
export const browserScripts = (html) => [...scripts(html)].filter((s) => s.code !== null && !OURS.includes(s.type)).map((s) => s.code);

// Everything but the scripts.
export function withoutScripts(html) {
  const kept = [];
  let from = 0;
  for (const script of scripts(html)) {
    kept.push(html.slice(from, script.from));
    from = script.to;
  }
  return [...kept, html.slice(from)].join("");
}

// What browsers may see of an answer that is still being written. It only ever grows:
// the start of a script tag is held back, because it may turn out to open server code.
export const visibleSoFar = (text) => takeServerCode(text).html.replace(/<(?:s(?:c(?:r(?:i(?:pt?)?)?)?)?)?$/i, "");
