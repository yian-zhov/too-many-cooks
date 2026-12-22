// Demo dishes for doors between pages, the libraries, and effects on the whole page.
export const door = (page, sign) => `<style>
button{width:100%;height:100%;border:0;border-radius:18px;background:#0b0b0f;color:#c6ff00;font:900 5vw/1 system-ui;cursor:pointer;transition:transform .2s cubic-bezier(.2,1.6,.4,1)}
button:hover{transform:scale(.92) rotate(-4deg)}
</style>
<button data-go="${page}" aria-label="${page}">${sign}</button>`;

export const shopSign = `<style>
:host{display:grid;place-items:center;align-content:center;gap:2vh;border-radius:22px;background:#ff7ac6}
h1{margin:0;font:900 8vw/1 system-ui}
button{padding:12px 26px;border:0;border-radius:99px;background:#0b0b0f;color:#fff;font:800 24px system-ui;cursor:pointer}
</style>
<h1>🛒</h1><button data-go="home" aria-label="home">🏠</button>`;

export const knot = `<style>:host{cursor:grab;touch-action:none}canvas{width:100%;height:100%;display:block}</style>
<canvas></canvas>
<script>
const THREE = await use("three");
const { clientWidth: w, clientHeight: h } = root.host;
const renderer = new THREE.WebGLRenderer({ canvas: root.querySelector("canvas"), antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(w, h, false);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 100);
camera.position.z = 5;
const shape = new THREE.Mesh(new THREE.TorusKnotGeometry(1, 0.34, 180, 32), new THREE.MeshStandardMaterial({ color: 0xc6ff00, metalness: 0.35, roughness: 0.25 }));
const [pink, blue] = [[0xff2e9f, -4], [0x2f6bff, 4]].map(([color, x]) => { const l = new THREE.PointLight(color, 120); l.position.set(x, 2, 3); return l; });
scene.add(shape, pink, blue, new THREE.AmbientLight(0xffffff, 1));
let spin = 0.01;
root.host.addEventListener("pointermove", (e) => { spin = Math.min(0.12, spin + Math.abs(e.movementX) / 2000); });
renderer.setAnimationLoop(() => {
  shape.rotation.x += spin / 2; shape.rotation.y += spin;
  spin += (0.01 - spin) * 0.02;
  renderer.render(scene, camera);
});
</script>`;

export const blocks = `<style>:host{border-radius:22px;background:#1746ff}canvas{width:100%;height:100%;display:block;touch-action:none}</style>
<canvas></canvas>
<script>
const { Engine, Runner, Bodies, Body, Composite } = await use("matter");
const c = root.querySelector("canvas"), g = c.getContext("2d"), W = c.width = c.clientWidth, H = c.height = c.clientHeight;
const engine = Engine.create(), wall = (x, y, w, h) => Bodies.rectangle(x, y, w, h, { isStatic: true });
Composite.add(engine.world, [wall(W / 2, H + 30, W * 2, 60), wall(-30, H / 2, 60, H * 4), wall(W + 30, H / 2, 60, H * 4)]);
const drop = (x, y) => {
  const size = 22 + Math.random() * 34;
  const body = Math.random() < 0.5 ? Bodies.circle(x, y, size / 2, { restitution: 0.7 }) : Bodies.rectangle(x, y, size, size, { restitution: 0.4 });
  body.hue = Math.random() * 360;
  Composite.add(engine.world, body);
  const all = Composite.allBodies(engine.world);
  if (all.length > 90) Composite.remove(engine.world, all[3]);
};
for (let i = 0; i < 40; i++) drop(Math.random() * W, -Math.random() * H);
c.addEventListener("pointerdown", (e) => {
  for (const b of Composite.allBodies(engine.world)) if (!b.isStatic) Body.setVelocity(b, { x: Math.random() * 16 - 8, y: -14 });
  for (let i = 0; i < 6; i++) drop(e.offsetX, e.offsetY);
});
Runner.run(Runner.create(), engine);
(function draw() {
  g.clearRect(0, 0, W, H);
  for (const { vertices, hue, isStatic } of Composite.allBodies(engine.world)) {
    if (isStatic) continue;
    g.fillStyle = "hsl(" + hue + " 95% 62%)";
    g.beginPath();
    for (const { x, y } of vertices) g.lineTo(x, y);
    g.fill();
  }
  requestAnimationFrame(draw);
})();
</script>`;

// Effects by style alone.
export const disco = `<style>
body{background:#0b0b0f}
.page{animation:hue 6s linear infinite,tilt 5s ease-in-out infinite alternate}
.piece:not([data-name=background]){animation:bob 1.1s ease-in-out infinite alternate}
.piece:nth-child(even){animation-delay:-.55s}
@keyframes hue{to{filter:hue-rotate(1turn)}}
@keyframes tilt{from{transform:perspective(1200px) rotateY(-9deg) scale(.94)}to{transform:perspective(1200px) rotateY(9deg) scale(.94)}}
@keyframes bob{to{translate:0 -14px;rotate:2deg}}
@media (prefers-reduced-motion:reduce){.page,.piece:not([data-name=background]){animation:none}}
</style>`;

// Every piece falls and can be thrown.
export const gravity = `<script>
const { Engine, Runner, Bodies, Body, Composite } = await use("matter");
const engine = Engine.create(), W = innerWidth, H = innerHeight, bodies = new Map();
const wall = (x, y, w, h) => Bodies.rectangle(x, y, w, h, { isStatic: true });
Composite.add(engine.world, [wall(W / 2, H + 100, W * 3, 200), wall(-100, 0, 200, H * 6), wall(W + 100, 0, 200, H * 6)]);
Runner.run(Runner.create(), engine);
addEventListener("pointerdown", (e) => {
  for (const { body } of bodies.values()) {
    const dx = body.position.x - e.clientX, dy = body.position.y - e.clientY, far = Math.hypot(dx, dy) + 60;
    Body.setVelocity(body, { x: (dx / far) * 18, y: (dy / far) * 18 - 9 });
    Body.setAngularVelocity(body, dx / far / 12);
  }
});
(function step() {
  const here = pieces().filter((el) => el.dataset.name !== "background");
  for (const [el, { body }] of bodies) if (!here.includes(el)) { Composite.remove(engine.world, body); bodies.delete(el); }
  for (const el of here) {
    if (!bodies.has(el)) {
      const x = el.offsetLeft + el.offsetWidth / 2, y = el.offsetTop + el.offsetHeight / 2;
      const body = Bodies.rectangle(x, y, Math.min(el.offsetWidth, W * 0.6) * 0.9, Math.min(el.offsetHeight, H * 0.5) * 0.9, { restitution: 0.5 });
      Composite.add(engine.world, body);
      bodies.set(el, { body, x, y });
    }
    const { body, x, y } = bodies.get(el);
    el.style.translate = (body.position.x - x) + "px " + (body.position.y - y) + "px";
    el.style.rotate = body.angle + "rad";
  }
  requestAnimationFrame(step);
})();
</script>`;
