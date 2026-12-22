// A scripted stand-in for the model: a few canned dishes, streamed at a model's pace. No network, no cost.
import { setTimeout as sleep } from "node:timers/promises";
import { NAME, THEME } from "../public/place.js";
import { blocks, disco, door, gravity, knot, shopSign } from "./dishes-fx.mjs";
import { guestbook, score } from "./dishes-shared.mjs";
import { drawDemo } from "./sticker-demo.mjs";

const COLORS = [[/红|red/i, "#ff2e3f"], [/蓝|blue/i, "#1746ff"], [/绿|green/i, "#00b566"], [/黄|yellow/i, "#ffd60a"], [/粉|pink/i, "#ff7ac6"], [/黑|black/i, "#0b0b0f"], [/白|white/i, "#ffffff"], [/紫|purple/i, "#7a2cff"], [/橙|orange/i, "#ff7a00"]];
const color = (p) => COLORS.find(([re]) => re.test(p))?.[1];
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.codePointAt(0)) >>> 0, 7);

// Decoration lets clicks through to the pieces below it.
const canvas = (body) => `<style>:host{pointer-events:none}canvas{width:100%;height:100%;display:block}</style>
<canvas></canvas>
<script>
const c = root.querySelector("canvas"), g = c.getContext("2d");
const W = c.width = c.clientWidth, H = c.height = c.clientHeight;
${body}
</script>`;

const title = (text, ink) => `<style>
h1{margin:0;height:100%;display:grid;place-items:center;font:900 11vw/.9 system-ui;letter-spacing:-.06em;color:${ink};text-align:center;animation:pop .7s cubic-bezier(.2,1.6,.4,1)}
@keyframes pop{from{transform:scale(.3) rotate(-8deg)}}
</style>
<h1>${esc(text)}</h1>`;

const WHOLE = [0, 0, 100, 100];
// What people say, the piece it becomes, its box and its code.
const FIXED = [
  [/留言板|guestbook/i, "guestbook", [3, 10, 40, 56], guestbook],
  [/抢分|score/i, "score", [46, 10, 40, 56], score],
  [/门|door/i, "door", [40, 40, 20, 24], door("shop", "🚪")],
  [/立体|3d/i, "knot", [28, 14, 44, 62], knot],
  [/物理|积木|physics/i, "blocks", [52, 34, 44, 50], blocks],
  [/重力|gravity/i, "effects", WHOLE, gravity],
  [/特效|迪斯科|disco|effects/i, "effects", WHOLE, disco],
];

const PIXELS = `<style>
:host{font-family:ui-monospace,monospace;letter-spacing:.02em}
*{border-radius:0!important;text-shadow:none!important}
h1,h2,h3,p,li,label,b{font-family:ui-monospace,monospace!important}
button,input,select,textarea{font:800 1em/1.3 ui-monospace,monospace!important;background:#ffd60a!important;color:#0b0b0f!important;border:4px solid #0b0b0f!important;box-shadow:4px 4px 0 #0b0b0f!important}
button:active{translate:4px 4px;box-shadow:none!important}
:focus-visible{outline:4px solid #1746ff!important}
</style>`;

// Everything on the page in three columns, by name.
function inColumns(pieces) {
  const names = Object.keys(pieces).filter((name) => NAME.test(name) && !["background", "effects"].includes(name)).toSorted(), rows = Math.ceil(names.length / 3);
  return Object.fromEntries(names.map((name, i) => [name, [2 + (i % 3) * 33, 10 + Math.floor(i / 3) * (86 / rows), 30, Math.max(8, 86 / rows - 3)]]));
}

function dish(p, pieces) {
  if (/三列|three columns/i.test(p)) return [{ action: "move" }, JSON.stringify({ boxes: inColumns(pieces) })];
  if (/主题|theme/i.test(p)) return /删|去掉|remove/i.test(p) ? [{ action: "remove", target: THEME }, ""] : [{ action: "theme" }, PIXELS];
  if (/商店|shop/i.test(p)) return [{ action: "put", page: "shop", target: "sign", box: [30, 20, 40, 40] }, shopSign];
  if (/死循环|infinite loop/i.test(p)) return [{ action: "put", target: "trap", box: [35, 60, 30, 20] }, `<b>trap</b><script>while (true) {}</script>`];
  if (/清空|全删|wipe/i.test(p)) return [{ action: "wipe" }, ""];
  const gone = /删|去掉|remove/i.test(p);
  for (const [words, target, box, html] of FIXED)
    if (words.test(p)) return gone ? [{ action: "remove", target }, ""] : [{ action: "put", target, box }, html];
  if (/背景|background/i.test(p)) {
    if (gone) return [{ action: "remove", target: "background" }, ""];
    const c = color(p) ?? "#1746ff";
    return [{ action: "put", target: "background", box: [0, 0, 100, 100] }, `<style>
:host{background:${c}}
i{position:absolute;inset:-20%;background:repeating-conic-gradient(from 0deg,#fff2 0 8deg,#0000 8deg 16deg);animation:spin 60s linear infinite}
@keyframes spin{to{transform:rotate(1turn)}}
</style>
<i></i>`];
  }
  if (/标题|title/i.test(p)) {
    if (gone) return [{ action: "remove", target: "title" }, ""];
    const old = pieces.title?.html;
    const text = p.match(/[「“"](.+?)[」”"]/)?.[1] ?? old?.match(/<h1>(.*?)<\/h1>/)?.[1] ?? "乱炖";
    const ink = color(p) ?? old?.match(/;color:(#\w+)/)?.[1] ?? "#0b0b0f";
    return [{ action: "put", target: "title", box: [5, 12, 90, 34] }, title(text, ink)];
  }
  if (/雨|rain/i.test(p)) return [{ action: "put", target: "rain", box: [0, 0, 100, 100] }, canvas(`const drops = Array.from({ length: 160 }, () => ({ x: Math.random() * W, y: Math.random() * H, v: 6 + Math.random() * 12 }));
(function rain() {
  g.clearRect(0, 0, W, H); g.strokeStyle = "#7fd4ff"; g.lineWidth = 2; g.beginPath();
  for (const d of drops) { d.y = (d.y + d.v) % H; g.moveTo(d.x, d.y); g.lineTo(d.x - 2, d.y + d.v * 2); }
  g.stroke(); requestAnimationFrame(rain);
})();`)];
  if (/蛇|snake|球|ball/i.test(p)) return [{ action: "put", target: "balls", box: [10, 45, 80, 45] }, canvas(`const balls = Array.from({ length: 26 }, (_, i) => ({ x: Math.random() * W, y: 0, vx: Math.random() * 8 - 4, vy: 0, r: 10 + Math.random() * 26, h: i * 14 }));
(function step() {
  g.clearRect(0, 0, W, H);
  for (const b of balls) {
    b.vy += .4; b.x += b.vx; b.y += b.vy;
    if (b.y + b.r > H) { b.y = H - b.r; b.vy *= -.9; if (Math.abs(b.vy) < 5) b.vy = -16; }
    if (b.x < b.r || b.x > W - b.r) { b.vx *= -1; b.x = Math.max(b.r, Math.min(W - b.r, b.x)); }
    g.fillStyle = "hsl(" + b.h + " 95% 58%)"; g.beginPath(); g.arc(b.x, b.y, b.r, 0, 7); g.fill();
  }
  requestAnimationFrame(step);
})();`)];
  if (/猫|cat/i.test(p)) return [{ action: "put", target: "cat", box: [0, 66, 100, 28] }, `<style>
:host{pointer-events:none}
b{position:absolute;bottom:0;font-size:20vh;animation:walk 9s linear infinite}
b span{display:block;transform:scaleX(-1);animation:hop .45s ease-in-out infinite alternate}
@keyframes walk{from{left:-20%}to{left:110%}}
@keyframes hop{to{transform:scaleX(-1) translateY(-18%) rotate(8deg)}}
</style>
<b><span>🐈</span></b>`];
  if (/时钟|clock/i.test(p)) return [{ action: "put", target: "clock", box: [70, 5, 27, 16] }, `<style>p{margin:0;font:800 5vw/1 ui-monospace,monospace;background:#0b0b0f;color:#c6ff00;padding:.25em;border-radius:.2em;text-align:center}</style>
<p></p>
<script>
const p = root.querySelector("p"), tick = () => p.textContent = new Date().toLocaleTimeString("en-GB");
tick(); setInterval(tick, 1000);
</script>`];
  const h = hash(p);
  return [{ action: "put", target: `note-${h.toString(36)}`, box: [2 + (h % 70), 44 + ((h >> 8) % 30), 28, 26] }, `<style>
:host{display:grid;place-items:center}
p{margin:0;max-width:76%;padding:.7em .8em;font:800 1.5vw/1.15 system-ui;color:#0b0b0f;background:hsl(${h % 360} 95% 68%);transform:rotate(${(h % 13) - 6}deg);animation:sway 2.4s ease-in-out infinite alternate}
@keyframes sway{to{transform:rotate(${(h % 13) - 1}deg) scale(1.06)}}
</style>
<p>${esc(p)}</p>`];
}

const onPage = (pieces, page) => Object.fromEntries(Object.values(pieces).filter((p) => p.page === page).map((p) => [p.name, p]));

export function createDemoCook({ pace = 1 } = {}) {
  return {
    draw: (order) => drawDemo({ ...order, pace }),
    async* translate({ text, lang, signal }) {
      await sleep(600 * pace, undefined, { signal });
      yield `[${lang}] ${text}`; // It knows no languages.
    },
    async triage({ prompt, page, pieces, signal }) {
      await sleep((500 + Math.random() * 500) * pace, undefined, { signal });
      return JSON.stringify({ request: prompt, kind: "new", hard: false, complaint: false, ...dish(prompt, onPage(pieces, page))[0] });
    },
    async* write({ prompt, plan, pieces, signal }) {
      const [{ box }, html] = dish(prompt, onPage(pieces, plan.page));
      if (plan.action === "move") return yield html;
      yield `${JSON.stringify({ box, notes: { is: `the demo's ${plan.target}` } })}\n`;
      for (let i = 0; i < html.length; i += 14) {
        await sleep(45 * pace, undefined, { signal });
        yield html.slice(i, i + 14);
      }
    },
  };
}
