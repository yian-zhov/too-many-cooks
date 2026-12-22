// Requests about the whole page: where its pieces lie, and one look for all of them. Everything about the answer can be told from the boxes and
// the style sheet, so it is judged without a browser. Whether a theme is a beautiful one is for people to say.
import { HOME, idOf, THEME } from "../public/place.js";
import { movableOn } from "../server/moves.mjs";
import { themeFault } from "../server/theme.mjs";
import { ME, OTHERS, SOMEONE } from "./eval-scenes.mjs";

const TOUCHING = 0.05; // of the smaller piece may lie under another one
const isOverlay = ([, , w, h]) => w >= 100 && h >= 100; // Rain lies over everything on purpose.

const lying = (boxes) => boxes.filter(([, box]) => !isOverlay(box));
function overlap([ax, ay, aw, ah], [bx, by, bw, bh]) {
  const w = Math.min(ax + aw, bx + bw) - Math.max(ax, bx), h = Math.min(ay + ah, by + bh) - Math.max(ay, by);
  return w > 0 && h > 0 ? (w * h) / Math.min(aw * ah, bw * bh) : 0;
}
const heaps = (boxes) => boxes.flatMap(([a, one], i) => boxes.slice(i + 1).filter(([, two]) => overlap(one, two) > TOUCHING).map(([b]) => `${a} and ${b}`));
const outside = (boxes) => boxes.filter(([, [x, y, w, h]]) => x + w > 101 || y + h > 101).map(([name]) => name);
const none = (list, bad, good) => ({ ok: !list.length, seen: list.length ? `${bad}: ${list.join(", ")}` : good });

// `boxes` are [name, box] of every piece that can be moved, after the answer, and `was` before it.
const APART = ({ boxes }) => none(heaps(lying(boxes)), "still overlap", "nothing overlaps");
const INSIDE = ({ boxes }) => none(outside(lying(boxes)), "reach over the edge", "all on the screen");
const only = (...names) => ({ boxes, was }) => none(boxes.filter(([name, box]) => !names.includes(name) && String(box) !== String(was.get(name))).map(([name]) => name), "also moved", "nothing else moved");
const where = (name, test, words) => ({ boxes }) => { const box = new Map(boxes).get(name); return { ok: Boolean(box && test(box)), seen: `${name} at [${box}], should be ${words}` }; };

const heap = OTHERS.map((p) => (["title", "cat", "clock"].includes(p.name) ? { ...p, box: [30, 30, p.box[2], p.box[3]] } : p));
const MOVES = [
  { id: "move-untangle-zh", start: heap, prompt: "东西全叠一块儿了,谁也看不清谁,帮忙理一理", checks: [APART, INSIDE] },
  { id: "move-corner-en", start: OTHERS, prompt: "tuck the clock away at the bottom right", checks: [where("clock", ([x, y, w, h]) => x + w / 2 > 70 && y + h / 2 > 75, "at the bottom right"), only("clock"), INSIDE] },
  { id: "move-top-half-zh", start: OTHERS, prompt: "标题独占上半个屏幕,其他的都挤到下面去",
    checks: [where("title", ([x, y, w, h]) => x <= 5 && y <= 5 && w >= 85 && h >= 35 && h <= 60, "all of the upper half"), APART, INSIDE] },
];

// The sheet without comments and with the values of its own variables put in. The last definition counts, as it does among rules of equal weight.
const VAR = /var\(\s*(--[\w-]+)\s*(?:,((?:[^()]|\([^()]*\))*))?\)/g;
function withValues(sheet) {
  const css = sheet.replace(/\/\*[^]*?\*\//g, " ");
  const values = new Map([...css.matchAll(/(--[\w-]+)\s*:([^;{}]*)/g)].map(([, name, value]) => [name, value.replace(/!\s*important/i, "").trim()]));
  const fill = (text, inside = []) => text.replace(VAR, (whole, name, otherwise) => {
    if (inside.includes(name)) return whole; // Variables that need each other have no value.
    const value = values.get(name) ?? otherwise;
    return value === undefined ? whole : fill(value.trim(), [...inside, name]);
  });
  return fill(css);
}

// What the rules for `selector` set, as one text. Good enough for the flat sheets models write.
const rulesFor = (css, selector) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, prelude]) => selector.test(prelude)).map(([, , body]) => body).join(";");
const sets = (selector, pattern, words) => ({ css }) => ({ ok: pattern.test(rulesFor(css, selector)), seen: words });
const BUTTON = /(^|[\s,(*])button\b/, ANY = /./;
const widest = (css) => Math.max(0, ...[...rulesFor(css, BUTTON).matchAll(/border(?:-width)?\s*:[^;]*?([\d.]+)px/g)].map(([, n]) => Number(n)));

export const PLAIN_THEME = `<style>
button { border: 2px solid #222 !important; background: #ffe9b0 !important; color: #222 !important; }
h1, p, b { font-family: Georgia, serif !important; }
</style>`;
const form = { name: "form", box: [5, 60, 25, 25], author: SOMEONE, prompt: "add a little form", html: `<style>input{width:60%}.go{color:navy}</style><input aria-label="Name"><button class="go">Go</button>` };
const THEMES = [
  { id: "theme-arcade-zh", start: [...OTHERS, form], prompt: "按钮、输入框和文字统统弄成八十年代街机厅的像素味",
    checks: [sets(ANY, /font[^;]*(mono|courier|pixel|press start|vt323)/i, "a font of fixed width"), sets(BUTTON, /border|box-shadow|background/, "buttons are dressed")] },
  { id: "theme-soft-en", start: [...OTHERS, form], prompt: "give every button and field in here soft round corners",
    checks: [sets(BUTTON, /border-radius\s*:\s*(?!0(px|em|rem|%)?\s*(!|;|$))[\d.]/, "buttons have round corners"), sets(/input|\*/, /border-radius\s*:\s*[\d.]*[1-9]/, "fields have round corners")] },
  { id: "theme-thicker-zh", start: [...OTHERS, form, { name: THEME, box: [0, 0, 100, 100], author: ME, prompt: "所有按钮换成奶油色", html: PLAIN_THEME }], prompt: "所有按钮的边框再粗一些",
    checks: [({ css }) => ({ ok: widest(css) > widest(PLAIN_THEME), seen: `borders of ${widest(PLAIN_THEME)} -> ${widest(css)} px` }), ({ css }) => ({ ok: /Georgia/.test(css) && /#ffe9b0/i.test(css), seen: "the rest of the theme" })] },
];

export const PAGE_CASES = [...MOVES.map((c) => ({ ...c, about: "move" })), ...THEMES.map((c) => ({ ...c, about: "theme" }))].map(({ prompt, ...c }) => ({ ...c, steps: [{ prompt }] }));

// `pieces` are those before, by id, and `changed` what became of those that are not the same any more. Returns { verdict, notes } like judgeEdit.
export function judgePage({ about, checks }, { pieces, changed }) {
  const theme = idOf(HOME, THEME), ids = Object.keys(changed);
  const wrong = about === "theme" ? ids.filter((id) => id !== theme) : ids.filter((id) => !pieces[id] || changed[id]?.html !== pieces[id].html);
  const results = [none(wrong, about === "theme" ? "changed more than the theme" : "changed more than places", "nothing else changed")];
  if (about === "theme") {
    const now = changed[theme], fault = now ? themeFault(now) : "there is no new theme";
    results.push({ ok: !fault, seen: fault ?? "a theme" }, ...(fault ? [] : checks.map((check) => check({ css: withValues(now.html.replace(/^<style>|<\/style>$/g, "")) }))));
  } else {
    const was = new Map(movableOn(pieces, HOME).map((p) => [p.name, p.box])), boxes = [...was].map(([name, box]) => [name, changed[idOf(HOME, name)]?.box ?? box]);
    results.push({ ok: ids.length > 0, seen: ids.length ? "moved" : "nothing moved" }, ...checks.map((check) => check({ boxes, was })));
  }
  const failed = results.filter((r) => !r.ok);
  return { verdict: failed.length ? "failed" : "passed", notes: (failed.length ? failed : results).map((r) => r.seen).join("; ") };
}
