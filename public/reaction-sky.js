// Draws the swarm on one canvas. It runs only while something is in the air. What is no built-in reaction is a sticker, from `sheets`.
import { REACTIONS } from "./reaction-set.js";
import { comboFade, createSwarm, poseOf } from "./reaction-swarm.js";

const FACE = 54, COMBO = 84, PUFF_MS = 420; // pixels, pixels, how long the ring and dots of a pop last
const FONT = `"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;

export function createSky(canvas, { number, sheets }) {
  const g = canvas.getContext("2d");
  const still = matchMedia("(prefers-reduced-motion: reduce)"), touch = matchMedia("(pointer: coarse)");
  const swarm = createSwarm({ device: () => (still.matches ? "calm" : touch.matches ? "phone" : "desktop") });
  let W = 0, H = 0, density = 1, running = false;
  let sprites = new Map(); // kind -> its face, drawn once: text is slow to draw, a picture is not

  function size() {
    density = Math.min(devicePixelRatio, 2);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = W * density; canvas.height = H * density;
    sprites = new Map();
  }
  addEventListener("resize", size);
  size();

  function spriteOf(kind) {
    if (sprites.has(kind)) return sprites.get(kind);
    const sprite = document.createElement("canvas"), side = Math.ceil(COMBO * density), pen = sprite.getContext("2d");
    sprite.width = side; sprite.height = side;
    pen.font = `${side * 0.78}px ${FONT}`;
    pen.textAlign = "center"; pen.textBaseline = "middle";
    pen.fillText(REACTIONS.get(kind), side / 2, side * 0.54);
    sprites.set(kind, sprite);
    return sprite;
  }

  // Draws a reaction that has been in the air for `age` ms, `side` pixels wide around the origin. A sticker is not there until its pictures are.
  function face(kind, age, t, side) {
    if (REACTIONS.has(kind)) return g.drawImage(spriteOf(kind), -side / 2, -side / 2, side, side);
    const found = sheets.at(kind, still.matches ? 0 : Math.max(0, age), t);
    if (!found) return;
    const [sheet, x, y, size] = found;
    g.drawImage(sheet, x, y, size, size, -side / 2, -side / 2, side, side);
  }

  const plain = () => g.setTransform(density, 0, 0, density, 0, 0);

  function puff(x, y, part, hue) {
    const reach = 1 - (1 - part) ** 3;
    g.globalAlpha = 1 - part;
    g.strokeStyle = g.fillStyle = `hsl(${hue} 100% 58%)`;
    g.lineWidth = 7 * (1 - part);
    g.beginPath(); g.arc(x, y, 10 + 38 * reach, 0, 7); g.stroke();
    for (let i = 0; i < 7; i++) {
      const a = i * 0.9 + hue, far = 18 + 52 * reach;
      g.beginPath(); g.arc(x + Math.cos(a) * far, y + Math.sin(a) * far, 4.5 * (1 - part), 0, 7); g.fill();
    }
  }

  function drawFlyer(p, t) {
    const pose = poseOf(p, t, still.matches);
    if (!pose) return;
    const x = (p.x * W) / 100, y = ((p.y + pose.fall) * H) / 100, part = (t - p.born) / PUFF_MS;
    if (part < 1 && !p.rain && !still.matches) { plain(); puff(x, y, part, p.hue); }
    const cos = Math.cos(pose.angle) * density, sin = Math.sin(pose.angle) * density;
    g.setTransform(cos * pose.sx, sin * pose.sx, -sin * pose.sy, cos * pose.sy, (x + pose.dx) * density, (y + pose.dy) * density);
    g.globalAlpha = pose.alpha;
    face(p.kind, t - p.born, t, FACE);
  }

  function drawCombo(c, t) {
    const kick = still.matches ? 0 : 0.22 * Math.max(0, 1 - (t - c.hit) / 180);
    const grow = still.matches ? 1 : 1 - Math.exp(-(t - c.born) / 110) * Math.cos((t - c.born) / 80);
    const scale = grow * (1 + kick) * density;
    g.setTransform(scale, 0, 0, scale, ((c.x * W) / 100) * density, ((c.y * H) / 100) * density);
    g.globalAlpha = Math.max(0, Math.min(1, comboFade(c, t), (t - c.born + 1) / 120));
    face(c.kind, t - c.born, t, COMBO);
    const text = `×${number(c.count)}`;
    g.font = "900 34px system-ui, sans-serif";
    g.lineWidth = 9;
    g.strokeStyle = "#0b0b0f"; g.fillStyle = "#c6ff00";
    g.strokeText(text, 30, 20); g.fillText(text, 30, 20);
  }

  function draw(t) {
    swarm.step(t);
    plain();
    g.clearRect(0, 0, W, H);
    running = !swarm.idle;
    if (!running) return;
    requestAnimationFrame(draw);
    Object.assign(g, { lineJoin: "round", textAlign: "left", textBaseline: "middle", direction: "ltr" }); // Drawn in screen coordinates, whatever the page's direction.
    for (const p of swarm.flyers) if (p.rain) drawFlyer(p, t);
    for (const p of swarm.flyers) if (!p.rain) drawFlyer(p, t);
    for (const c of swarm.combos) drawCombo(c, t);
    g.globalAlpha = 1;
  }

  function wake() {
    if (running) return;
    running = true;
    requestAnimationFrame(draw);
  }

  return {
    toss(kind, x, y) { swarm.toss(kind, x, y, performance.now()); wake(); },
    // A hidden tab draws no frames, so what comes in then would only pile up.
    show(rows) { if (!document.hidden) { swarm.show(rows, performance.now()); wake(); } },
    ready(kind) { if (!REACTIONS.has(kind)) sheets.ready(kind, performance.now()); },
    // A sticker that was taken down: out of the air, and its pictures too.
    drop(kind) { swarm.drop(kind); sheets.drop(kind); },
    dropOthers: swarm.dropOthers, clear: swarm.clear,
  };
}
