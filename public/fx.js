// Prompts as comets. Position always comes from the job's real stage; nothing here invents progress.
const calm = matchMedia("(prefers-reduced-motion: reduce)");

export function createFx(canvas) {
  const g = canvas.getContext("2d");
  const comets = new Map();
  let sparks = [], rings = [], crowd = 0;
  let W = 0, H = 0, quality = 1, slow = 0, last = performance.now();

  function size() {
    const d = Math.min(devicePixelRatio, 2);
    W = canvas.clientWidth; H = canvas.clientHeight; // On a phone the page is lower than the window.
    canvas.width = W * d; canvas.height = H * d;
    g.setTransform(d, 0, 0, d, 0, 0);
  }
  addEventListener("resize", size);
  size();

  const hue = (id) => [...id].reduce((h, c) => (h * 33 + c.charCodeAt(0)) % 360, 5);
  const center = (box) => [((box[0] + box[2] / 2) * W) / 100, ((box[1] + box[3] / 2) * H) / 100];

  // Nobody works on a prompt that is in line or whose author has left, so it waits at the bottom and leaves the place it is about alone.
  const waits = (c) => ["queued", "away"].includes(c.stage);
  function goal(c, t) {
    if (c.box && !waits(c)) {
      const [x, y] = center(c.box);
      const rx = Math.min((c.box[2] * W) / 200, W * 0.36), ry = Math.min((c.box[3] * H) / 200, H * 0.3);
      const a = t / 420 + c.phase;
      return [x + Math.cos(a) * rx, y + Math.sin(a) * ry];
    }
    const a = t / 1500 + c.phase;
    return [W / 2 + Math.cos(a) * Math.min(W * 0.42, 460), H - 110 + Math.sin(a) * 60];
  }

  function burst(c) {
    const [x, y] = c.box ? center(c.box) : [c.x, c.y];
    rings.push({ x, y, r: 10, life: 1, h: c.h });
    for (let i = 0; i < 70 * quality; i++) {
      const a = Math.random() * 7, v = 3 + Math.random() * 11;
      sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, h: c.h, ch: "" });
    }
  }

  function update(jobs, queued) {
    crowd = queued;
    const seen = new Set(jobs.map((j) => j.id));
    for (const id of [...comets.keys()]) if (!seen.has(id)) comets.delete(id);
    for (const j of jobs) {
      let c = comets.get(j.id);
      if (!c) comets.set(j.id, (c = { x: W / 2, y: H - 50, trail: [], h: hue(j.id), phase: hue(j.id) / 57, stage: "", chars: 0 }));
      if (j.stage === "live" && c.stage && c.stage !== "live") burst(c);
      const fresh = j.chars - c.chars;
      if (fresh > 0 && !calm.matches) for (const ch of j.tail.slice(-Math.min(fresh, 12 * quality)).replace(/\s/g, ""))
        sparks.push({ x: c.x, y: c.y, vx: Math.random() * 3 - 1.5, vy: -1 - Math.random() * 2, life: 1, h: c.h, ch });
      Object.assign(c, { stage: j.stage, box: j.box, chars: j.chars, prompt: j.prompt });
    }
  }

  function draw(t) {
    requestAnimationFrame(draw);
    const dt = Math.min(t - last, 50) / 16.7;
    // Sustained slow frames cost particles, never information.
    slow = slow * 0.95 + (t - last) * 0.05;
    last = t;
    quality = Math.max(0.15, Math.min(1, quality + (slow > 22 ? -0.02 : 0.005)));
    g.clearRect(0, 0, W, H);

    for (let i = 0; i < Math.min(crowd, 300); i++) {
      const a = (calm.matches ? 0 : t / 4000) + i * 2.4, r = 0.55 + (i % 9) / 20;
      g.fillStyle = `hsl(${(i * 47) % 360} 95% 55%)`;
      g.fillRect(W / 2 + Math.cos(a) * Math.min(W * 0.46, 520) * r, H - 60 + Math.sin(a) * 46 * r, 4, 4);
    }

    g.textBaseline = "middle"; g.textAlign = "left"; g.direction = "ltr"; // Drawn in screen coordinates, whatever the page's direction.
    for (const c of comets.values()) {
      if (["live", "lost", "failed", "gone"].includes(c.stage)) continue;
      const [x, y] = goal(c, calm.matches ? 0 : t);
      const k = calm.matches ? 1 : 1 - Math.pow(0.9, dt);
      c.x += (x - c.x) * k; c.y += (y - c.y) * k;
      c.trail.push([c.x, c.y]);
      if (c.trail.length > 26) c.trail.shift();
      const color = `hsl(${c.h} 100% 55%)`;
      g.lineCap = "round";
      c.trail.forEach(([px, py], i) => {
        if (!i) return;
        g.strokeStyle = color; g.globalAlpha = i / 30; g.lineWidth = (i / 26) * 13;
        g.beginPath(); g.moveTo(...c.trail[i - 1]); g.lineTo(px, py); g.stroke();
      });
      g.globalAlpha = 1;
      g.fillStyle = "#fff"; g.strokeStyle = color; g.lineWidth = 5;
      g.beginPath(); g.arc(c.x, c.y, 8, 0, 7); g.fill(); g.stroke();
      const label = c.prompt.length > 16 ? `${[...c.prompt].slice(0, 15).join("")}…` : c.prompt;
      g.font = "700 13px system-ui, sans-serif";
      const w = g.measureText(label).width + 16, lx = Math.min(Math.max(c.x + 16, 4), W - w - 4);
      g.fillStyle = "#0b0b0f"; g.beginPath(); g.roundRect(lx, c.y - 12, w, 24, 12); g.fill();
      g.fillStyle = "#fff"; g.fillText(label, lx + 8, c.y + 1);
    }

    sparks = sparks.slice(-900 * quality).filter((s) => (s.life -= 0.02 * dt) > 0);
    g.font = "700 14px ui-monospace, monospace";
    for (const s of sparks) {
      s.x += s.vx * dt; s.y += s.vy * dt; s.vx *= 0.97; s.vy *= 0.97;
      g.globalAlpha = s.life; g.fillStyle = `hsl(${s.h} 100% 50%)`;
      if (s.ch) g.fillText(s.ch, s.x, s.y); else g.fillRect(s.x, s.y, 6 * s.life, 6 * s.life);
    }
    rings = rings.filter((r) => (r.life -= 0.022 * dt) > 0);
    for (const r of rings) {
      r.r += 20 * dt;
      g.globalAlpha = r.life; g.strokeStyle = `hsl(${r.h} 100% 55%)`; g.lineWidth = 26 * r.life;
      g.beginPath(); g.arc(r.x, r.y, r.r, 0, 7); g.stroke();
    }
    g.globalAlpha = 1;
  }
  requestAnimationFrame(draw);
  return { update };
}
