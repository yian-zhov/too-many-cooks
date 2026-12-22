// How a piece is built, in a few words, for whoever dresses or arranges the whole page: which elements, classes, colors and fonts it has.
// Pure text, no I/O. It is read off the browser's part of the code and holds nothing but such names.
const TAGS = new Set("a article aside b button details dialog div em fieldset footer form h1 h2 h3 h4 h5 h6 header i img input kbd label legend li main meter nav ol output p pre progress section select small span strong summary svg table td textarea th ul video".split(" "));
const MOST = 280; // characters
const MANY = { tags: 10, classes: 14, colors: 8, vars: 8 };

const all = (text, pattern) => [...text.matchAll(pattern)].map((m) => m.slice(1).find((part) => part !== undefined) ?? m[0]);
// The most frequent first.
const ranked = (list) => [...Map.groupBy(list, (one) => one)].map(([one, { length }]) => [one, length]).toSorted((a, b) => b[1] - a[1]);
const names = (list, most) => ranked(list).slice(0, most).map(([one]) => one).join(" ");

// Scripts are read too: many pieces make their elements there.
export function outlineOf(html) {
  const tags = ranked(all(html, /<([a-z][a-z0-9]*)(?=[\s>/])|createElement\(\s*["'`]([a-z][a-z0-9]*)/g).filter((tag) => TAGS.has(tag))).slice(0, MANY.tags);
  const classes = all(html, /\bclass(?:Name)?\s*=\s*["'`]([^"'`]{1,200})|classList\.(?:add|toggle)\(\s*["'`]([^"'`]{1,60})/g).flatMap((text) => text.split(/\s+/)).filter((one) => /^[a-z][\w-]{0,30}$/i.test(one));
  const parts = [
    tags.map(([tag, n]) => (n > 1 ? `${tag} x${n}` : tag)).join(", "),
    ...[["classes", names(classes, MANY.classes)], ["colors", names(all(html, /#[\da-f]{3,8}\b/gi).map((one) => one.toLowerCase()), MANY.colors)],
      ["variables", names(all(html, /(--[a-z][\w-]{0,30})\s*:/gi), MANY.vars)], ["font", names(all(html, /font(?:-family)?\s*:\s*([\w ,./%-]{3,60})/g), 1)]].map(([what, list]) => list && `${what}: ${list}`),
  ].filter(Boolean).join("; ");
  const drawn = /<canvas|createElement\(\s*["'`]canvas/.test(html) ? "draws on a canvas" : "";
  return [parts.slice(0, MOST), drawn].filter(Boolean).join("; ") || "only text";
}
