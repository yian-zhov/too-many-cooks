// Whether a page's theme may go out: one style sheet for the insides of all pieces and nothing else. Pure, no I/O.
// That a style can load nothing from elsewhere is up to the stage's content security policy. Links are refused here so that the model hears of it.
export const MAX_THEME = 8000; // characters: whoever writes the next one is shown all of it
const DATA = /url\(\s*(["']?)data:(?:(?!url\()[^\\])*?\1\s*\)/gi;
const LINK = /@import|url\(|image-set\(\s*["']|\/\/[\w[]/i;
// What may be set on a piece as a whole: only what its insides inherit. Anything else would paint over pieces, hide them or move them.
const INHERITED = /^(--[\w-]+|font(-[\w-]+)?|color|color-scheme|accent-color|caret-color|cursor|letter-spacing|word-spacing|line-height|text-[\w-]+|-webkit-(font|text)-[\w-]+)$/i;

// "\75 rl(" is "url(" to a browser. Characters that could open or close something are not needed here.
const spelledOut = (css) => css.replace(/\\(?:([\da-f]{1,6})\s?|([^]))/gi, (_, hex, one) => {
  const code = hex ? parseInt(hex, 16) : one.codePointAt(0), c = code <= 0x10ffff ? String.fromCodePoint(code) : "_";
  return /[\w:/@(*.-]/.test(c) ? c : "_";
});

// Without comments, and with every text and address left empty.
const bare = (css) => spelledOut(css.replace(/\\[^]|\/\*[^]*?(?:\*\/|$)|"(?:[^"\\]|\\[^])*"|'(?:[^'\\]|\\[^])*'|url\([^"')]*\)/gi, (one) => (one[0] === "\\" ? one : one[0] === "/" ? " " : `""`)));

// The last part of each selector in a list, such as "b:hover" of ".a b:hover": what the rule is about.
function subjectsOf(prelude) {
  let depth = 0;
  const flat = [...prelude].map((c) => { if (c === "(") depth++; if (c === ")") depth--; return depth && /[\s,>+~]/.test(c) ? "_" : c; }).join("");
  return flat.split(",").map((part) => part.trim().split(/[\s>+~]+/).at(-1));
}

// The first thing set on a piece as a whole that may not be, "" if there is none, or null if the brackets do not match.
function setOnPieces(css) {
  const text = bare(css), inside = [false]; // for each open block, whether it is about a piece as a whole
  let from = 0, found = "";
  for (let i = 0; i < text.length; i++) {
    if (!"{};".includes(text[i])) continue;
    const part = text.slice(from, i).trim(), host = inside.at(-1);
    from = i + 1;
    if (text[i] === "{") inside.push(part.startsWith("@") ? host : subjectsOf(part).some((one) => one.includes(":host") || (host && one.includes("&"))));
    else {
      const name = part.split(":")[0].trim();
      if (host && name && !name.startsWith("@") && !INHERITED.test(name)) found ||= name;
      if (text[i] === "}" && inside.length < 2) return null;
      if (text[i] === "}") inside.pop();
    }
  }
  return inside.length === 1 ? found : null;
}

// What is wrong with it, in words for the model that wrote it, or null.
export function themeFault({ html, code }) {
  if (code) return "A theme has no server code.";
  const css = /^<style>([^]*)<\/style>$/i.exec(html.trim())?.[1], rest = css && spelledOut(css).replace(DATA, "");
  if (css === undefined || /<[a-z/!?]/i.test(rest)) return "A theme is exactly one <style> and nothing else: no attributes, no elements, no script.";
  if (html.length > MAX_THEME) return `The theme has ${html.length} characters and may have ${MAX_THEME}.`;
  if (LINK.test(rest)) return "There is no network: use no @import and no url() except data: addresses.";
  const bad = setOnPieces(css);
  if (bad === null) return "The brackets of the style sheet do not match.";
  return bad ? `"${bad.slice(0, 40)}" may not be set on :host: that is a whole piece, and some fill the screen. Only fonts, text, color and variables may be. Style the elements inside instead.` : null;
}
