// What the film shows: the page as it is at the start, and the nine changes. The answers of the model are written here
// beforehand; everything after that, from the server to the screens, is the real site.

const WALL = `<style>
:host{background-color:#fff;transition:background-color 1.2s}
</style>`;

const TITLE = `<style>
:host{display:flex;flex-direction:column;justify-content:center;color:#111;transition:color .8s}
h1,p{margin:0}
h1{font:400 44px/1.15 "Liberation Sans",sans-serif}
p{margin-top:8px;font:400 26px/1.3 "Liberation Sans",sans-serif}
</style>
<h1>Nine strangers are changing this page.</h1>
<p>A tenth is still typing one sentence.</p>`;

const GUESTBOOK = `<style>
:host{display:flex;flex-direction:column;gap:12px;padding:18px 22px;background-color:#f1f1f1;color:#222;transition:background-color .8s,color .8s,border-radius .8s}
h2{margin:0;font-size:24px;line-height:1.2}
:host,textarea,button{font-family:"Liberation Sans",sans-serif}
ol{flex:1;min-height:0;margin:0;padding:0;list-style:none;overflow:auto;scrollbar-width:none;font-size:18px;line-height:1.35}
li{padding:5px 0}
form{display:flex;align-items:flex-end;gap:14px;margin:0}
textarea{flex:1;height:178px;box-sizing:border-box;padding:10px 14px;border:2px solid #999;border-radius:6px;background-color:#fff;color:inherit;font-size:19px;line-height:1.28;resize:none;transition:border-color .8s}
textarea:focus-visible{outline:3px solid #2f6fed;outline-offset:1px}
button{padding:8px 14px;border:1px solid #888;border-radius:4px;background:#ddd;color:#111;font-size:17px}
</style>
<h2>Guestbook</h2>
<ol aria-live="polite"></ol>
<form>
<textarea aria-label="Your message" maxlength="600"></textarea>
<button type="button">Send</button>
</form>
<script>
const said = root.querySelector("ol"), field = root.querySelector("textarea");
shared.on("notes", (notes = []) => {
  said.replaceChildren(...notes.map(({ text }) => Object.assign(document.createElement("li"), { textContent: String(text) })));
  said.scrollTop = said.scrollHeight;
});
async function send() {
  const text = field.value.trim();
  if (text && await shared.push("notes", { text }) && field.value.trim() === text) field.value = "";
}
root.querySelector("button").onclick = send;
field.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } };
</script>`;

const DUMPLINGS = `<style>
canvas{display:block;width:100%;height:100%}
</style>
<canvas role="img" aria-label="Three dumplings on a turning plate"></canvas>
<script>
const DOUGH = "#efe6d6", SHINE = 12;
const THREE = await use("three");
const turn = keep("turn", () => ({ angle: 0 }));
const canvas = root.querySelector("canvas"), { clientWidth: w, clientHeight: h } = root.host;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setSize(w * 0.75, h * 0.75, false); // As many dots as the page has beside the open list.
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(27, w / h, 0.1, 50), plate = new THREE.Group();
camera.position.set(0, 4.6, 6.6);
camera.lookAt(0, 0.1, 0);
const sun = new THREE.DirectionalLight("#fff", 2.6);
sun.position.set(-3, 6, 4);
scene.add(plate, sun, new THREE.HemisphereLight("#fff", "#b9a58c", 1.7));

// A crescent with a pleated ridge along its top.
function dumpling() {
  const LONG = 44, ROUND = 20, points = [], faces = [];
  for (let i = 0; i <= LONG; i++) for (let j = 0; j <= ROUND; j++) {
    const t = i / LONG, bend = (t - 0.5) * 2.1, around = (j / ROUND) * Math.PI * 2, thick = 0.4 * Math.sin(Math.PI * t) ** 0.55;
    const top = Math.exp(-((around - Math.PI / 2) ** 2) / 0.07) * Math.sin(Math.PI * t) ** 0.5, pleat = top * 0.07 * Math.sin(t * 62);
    const out = 1 + Math.cos(around) * thick + pleat, up = Math.max(-0.22, Math.sin(around) * thick * 0.8) + top * 0.24;
    points.push(Math.sin(bend) * out, up, Math.cos(bend) * out - 0.8);
    if (i < LONG && j < ROUND) { const a = i * (ROUND + 1) + j, b = a + ROUND + 1; faces.push(a, b, a + 1, b, b + 1, a + 1); }
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  shape.setIndex(faces);
  shape.computeVertexNormals();
  return shape;
}
const shape = dumpling(), dough = new THREE.MeshPhongMaterial({ color: DOUGH, shininess: SHINE, specular: "#554433" });
for (let i = 0; i < 3; i++) {
  const one = new THREE.Mesh(shape, dough), holder = new THREE.Group();
  one.position.set(0, 0.34, 1);
  holder.rotation.y = (i * Math.PI * 2) / 3;
  holder.add(one);
  plate.add(holder);
}
plate.add(new THREE.Mesh(new THREE.CylinderGeometry(2.25, 1.7, 0.2, 64), new THREE.MeshPhongMaterial({ color: "#ffffff" })));
for (const [size, thick] of [[2.05, 0.05], [1.88, 0.02]]) {
  const ring = new THREE.Mesh(new THREE.TorusGeometry(size, thick, 8, 72), new THREE.MeshPhongMaterial({ color: "#2458b8" }));
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.1;
  plate.add(ring);
}
let last = performance.now();
function draw() {
  const now = performance.now();
  turn.angle += 0.9 * Math.min(0.1, (now - last) / 1000);
  last = now;
  plate.rotation.y = turn.angle;
  root.host.dataset.angle = turn.angle;
  renderer.render(scene, camera);
}
if (matchMedia("(prefers-reduced-motion:reduce)").matches) draw(); else renderer.setAnimationLoop(draw);
</script>`;

const TIMER = `<style>
:host{display:grid;place-items:center}
.dial{display:grid;place-content:center;box-sizing:border-box;width:260px;height:92px;border:2px solid #999;border-radius:6px;background-color:#f1f1f1;color:#111;text-align:center;font-family:"Liberation Sans",sans-serif;transition:width .8s,height .8s,border-radius .8s,background-color .8s,color .8s,border-color .8s}
small{font-size:15px}
b{font-size:36px;line-height:1.1;font-variant-numeric:tabular-nums}
</style>
<div class="dial"><small>Ready in</small><b class="left"></b></div>
<script>
const pot = keep("pot", () => ({ until: Date.now() + 120000 })), left = root.querySelector(".left");
function draw() {
  const tenths = Math.max(0, Math.round((pot.until - Date.now()) / 100));
  left.textContent = \`\${Math.floor(tenths / 600)}:\${String(Math.floor(tenths / 10) % 60).padStart(2, "0")}.\${tenths % 10}\`;
  requestAnimationFrame(draw);
}
draw();
</script>`;

const RAIN = `<style>
:host{pointer-events:none;overflow:hidden}
i{position:absolute;top:-90px;font:normal 46px/1 "Noto Color Emoji";animation:fall linear infinite both}
@keyframes fall{to{transform:translateY(860px) rotate(200deg)}}
@media (prefers-reduced-motion:reduce){i{animation-play-state:paused}}
</style>
<script>
root.append(...Array.from({ length: 26 }, (_, i) => {
  const drop = Object.assign(document.createElement("i"), { textContent: "\u{1F95F}" });
  drop.style.cssText = \`left:\${(i * 37) % 97}%;animation-duration:\${(3.4 + ((i * 7) % 10) / 6).toFixed(2)}s;animation-delay:\${((i * 13) % 26) / 8}s\`;
  return drop;
}));
</script>`;

const SWAP = `<style>
.piece{transition:translate 1.1s cubic-bezier(.5,0,.2,1)}
.piece[data-name="guestbook"]{translate:38vw}
.piece[data-name="dumplings"],.piece[data-name="timer"]{translate:-58vw}
</style>`;

const edit = (search, replace) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE\n`;

// Before the camera runs. The boxes leave the middle of the text field free of the prompts that the site shows over the page.
export const BEFORE = [
  { prompt: "A plain white wall", target: "background", box: [0, 0, 100, 100], code: WALL },
  { prompt: "A headline that says what is going on here", target: "title", box: [4, 5, 92, 23], code: TITLE },
  { prompt: "A guestbook", target: "guestbook", box: [4, 32, 54, 60], code: GUESTBOOK },
  { prompt: "Three dumplings on a turning plate, in 3D", target: "dumplings", box: [62, 30, 34, 42], code: DUMPLINGS },
  { prompt: "A countdown until they are done", target: "timer", box: [62, 70, 34, 20], code: TIMER },
];
export const NOTES_BEFORE = ["Hello from the kitchen!", "Who took my apron?"];

// `at` is when that person presses Enter, in ms after the camera has started. The third and the fourth are written at the same time.
export const CHANGES = [
  { at: 1_600, who: "ada", target: "background", prompt: "Paint the wall mustard yellow", code: edit(":host{background-color:#fff;", ":host{background-color:#ffc83a;") },
  { at: 3_800, who: "bo", target: "title", prompt: "标题换成又粗又大的报纸字体，番茄红", code: edit(":host{display:flex;flex-direction:column;justify-content:center;color:#111;", ":host{display:flex;flex-direction:column;justify-content:center;color:#b3180f;")
    + edit(`h1{font:400 44px/1.15 "Liberation Sans",sans-serif}`, `h1{font:900 64px/1.02 "Liberation Serif",serif;letter-spacing:-.02em}`) + edit(`p{margin-top:8px;font:400 26px/1.3 "Liberation Sans",sans-serif}`, `p{margin-top:8px;font:italic 700 30px/1.2 "Liberation Serif",serif}`) },
  { at: 6_000, who: "carmen", target: "guestbook", prompt: "El libro, en papel crema con tinta azul", code: edit("background-color:#f1f1f1;color:#222;", "background-color:#fff6df;color:#17336e;border-radius:18px;") + edit("border:2px solid #999;border-radius:6px;background-color:#fff;", "border:2px solid #17336e;border-radius:12px;background-color:#fffdf6;") },
  { at: 6_300, who: "dev", target: "guestbook", prompt: "Typewriter letters in the guestbook", code: edit(`:host,textarea,button{font-family:"Liberation Sans",sans-serif}`, `:host,textarea,button{font-family:"Liberation Mono",monospace}`) },
  { at: 9_600, who: "emi", target: "guestbook", prompt: "送信ボタンを大きな赤い餃子ボタンにして", code: edit(`button{padding:8px 14px;border:1px solid #888;border-radius:4px;background:#ddd;color:#111;font-size:17px}`, `button{display:grid;place-items:center;width:112px;height:112px;border:0;border-radius:50%;background:#c4281a;color:#fff;font-size:21px;font-weight:700;box-shadow:0 5px 0 #7d140b}\nbutton span{font:40px/1.1 "Noto Color Emoji"}`)
    + edit(`<button type="button">Send</button>`, `<button type="button"><span aria-hidden="true">\u{1F95F}</span>Send</button>`) },
  { at: 11_800, who: "fleur", target: "dumplings", prompt: "Fais dorer les raviolis à la poêle", code: edit(`const DOUGH = "#efe6d6", SHINE = 12;`, `const DOUGH = "#e08a1e", SHINE = 70;`) },
  { at: 13_800, who: "gustav", target: "timer", prompt: "Mach den Timer rund und knallrot", code: edit("width:260px;height:92px;border:2px solid #999;border-radius:6px;background-color:#f1f1f1;color:#111;", "width:142px;height:142px;border:7px solid #fff6df;border-radius:50%;background-color:#c4281a;color:#fff;") + edit("b{font-size:36px;", "b{font-size:32px;") },
  { at: 15_800, who: "hana", target: "effects", kind: "new", box: [0, 24, 100, 5], prompt: "Swap left and right", code: SWAP },
  { at: 18_200, who: "ivan", target: "rain", kind: "new", box: [0, 0, 100, 100], prompt: "Let it rain dumplings! \u{1F95F}", code: RAIN },
];

export const SENTENCE = "I only wanted to leave one sentence here, but somebody painted the wall, somebody else changed the letters under my fingers, now the whole table is on the other side of the room, and I have not stopped typing once.";
export const TYPING = { from: 900, to: 22_800 }; // ms after the camera has started
export const LENGTH = 27_500;
