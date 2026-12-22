// The reactions button, its tray, and the layer that takes the clicks while a reaction is picked.
import { createOwn } from "./reaction-own.js";
import { REACTIONS } from "./reaction-set.js";
import { pictureOf } from "./sticker-film.js";

const BEAT_MS = 120; // between two throws of a held pointer
const MOST_WAITING = 20; // what one request may hold
const FIRST_WAIT_MS = 200; // until the server has said how long
const OFF = "reactions-off";

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const within = (n) => Math.round(Math.min(100, Math.max(0, n)) * 10) / 10;

// The first throw goes out at once. What follows is collected for as long as the server's last answer says: the more
// people, the longer. Never two requests at a time.
function createSender(post) {
  let waiting = [], busy = false, wait = FIRST_WAIT_MS;
  async function send() {
    if (busy) return;
    busy = true;
    while (waiting.length) {
      const hits = waiting;
      waiting = [];
      const began = performance.now();
      try {
        ({ wait } = await post(hits));
      } catch (e) {
        console.warn(e.message); // Not sent again: a reaction that comes late is worth nothing.
      }
      await pause(wait - (performance.now() - began));
    }
    busy = false;
  }
  return {
    add(hit) { waiting = [...waiting, hit].slice(-MOST_WAITING); send(); },
    drop() { waiting = []; },
  };
}

const faceOf = (kind) => `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><text x="24" y="37" font-size="36" text-anchor="middle">${REACTIONS.get(kind)}</text></svg>`;

// `sky` draws, `post(body)` sends, `page()` is the page the visitor is on, `onDraw` is called when the tray or the hint has come or gone.
// `onPick` is called when another reaction or none is in hand, `onThrow` when the page is touched with it, `onClose` with the tray.
export function createReactions({ $, storage, sky, page, post, onDraw, onPick = () => {}, onThrow = () => {}, onClose = () => {}, random = Math.random }) {
  const own = createOwn(() => performance.now());
  const sender = createSender((hits) => post({ page: page(), hits }));
  const held = new Map(); // pointer id -> [x, y]
  let picked = null, open = false, resting = false, turn = 0, beat = null;

  const faces = [...REACTIONS].map(([kind, face], i) => {
    const b = document.createElement("button");
    b.type = "button"; b.dataset.kind = kind; b.textContent = face; // A screen reader says an emoji's name in its own language.
    b.style.setProperty("--i", i);
    b.onclick = ({ detail }) => choose(kind, faceOf(kind), detail);
    return b;
  });
  const mute = $("react-mute");
  $("faces").replaceChildren(...faces);
  const stops = [...faces, $("pack-open"), mute];

  function toss(x, y) {
    const hit = [picked, within(x), within(y)];
    sky.toss(...hit);
    own.add(hit);
    sender.add(hit);
    if (!$("react-hint").hidden) { $("react-hint").hidden = true; onDraw(); }
  }

  function letGo() {
    held.clear();
    clearTimeout(beat);
    beat = null;
  }

  function draw() {
    $("tray").hidden = !open;
    $("react").setAttribute("aria-expanded", open);
    $("aim").hidden = !picked;
    for (const b of faces) b.setAttribute("aria-pressed", b.dataset.kind === picked);
    onDraw();
  }

  // `face` is an SVG for the pointer. It is only ever used as a picture.
  function choose(kind, face, detail) {
    if (!picked) $("react-hint").hidden = false;
    picked = kind;
    $("aim").style.cursor = `url("${pictureOf(face)}") 24 24, crosshair`;
    sky.ready(kind);
    draw();
    onPick();
    // Pressed with a key, which points nowhere: somewhere around the middle.
    if (!detail) toss(30 + random() * 40, 35 + random() * 35);
  }

  function putDown() {
    picked = null;
    $("react-hint").hidden = true;
    $("aim").style.cursor = "";
    letGo();
    draw();
    onPick();
  }

  function close() {
    open = false;
    putDown();
    onClose();
  }

  $("react").onclick = () => {
    if (open) return close();
    open = true;
    draw();
  };
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !open || e.isComposing) return;
    if (["report", "panel", "works"].some((id) => $(id).open)) return; // The key closes that dialog, and only that.
    close();
    $("react").focus();
  });

  // The arrow keys move inside the tray, so Tab passes it in one step.
  function stopAt(el) { for (const b of stops) b.tabIndex = b === el ? 0 : -1; }
  stopAt(stops[0]);
  $("tray").onkeydown = (e) => {
    const way = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!way) return;
    e.preventDefault();
    const step = document.documentElement.dir === "rtl" ? -way : way;
    const next = stops[(stops.indexOf(e.target) + step + stops.length) % stops.length];
    stopAt(next);
    next.focus();
  };

  // Percent of the page as it is on the screen now, smaller beside the open list.
  function placeOf({ clientX, clientY }) {
    const { left, top, width, height } = $("aim").getBoundingClientRect();
    return [((clientX - left) / width) * 100, ((clientY - top) / height) * 100];
  }

  // Several fingers take turns, so one person never throws faster than the server lets them.
  function again() {
    const [x, y] = [...held.values()][turn++ % held.size];
    toss(x + (random() - 0.5) * 6, y + (random() - 0.5) * 6);
    beat = setTimeout(again, BEAT_MS);
  }
  const aim = $("aim");
  aim.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    aim.setPointerCapture(e.pointerId);
    onThrow();
    held.set(e.pointerId, placeOf(e));
    toss(...placeOf(e));
    beat ??= setTimeout(again, BEAT_MS);
  });
  aim.addEventListener("pointermove", (e) => { if (held.has(e.pointerId)) held.set(e.pointerId, placeOf(e)); });
  aim.addEventListener("lostpointercapture", (e) => { held.delete(e.pointerId); if (!held.size) letGo(); });
  aim.addEventListener("contextmenu", (e) => e.preventDefault()); // What a long press brings up on a phone.

  const isOff = () => storage.getItem(OFF) !== null;
  const drawMute = () => mute.setAttribute("aria-pressed", isOff());
  mute.onclick = () => {
    if (isOff()) storage.removeItem(OFF);
    else { storage.setItem(OFF, "1"); sky.dropOthers(); }
    drawMute();
  };
  drawMute();
  draw();

  return {
    choose, get picked() { return picked; },
    // This one is no longer there to be thrown.
    drop(kind) { if (picked === kind) putDown(); },
    show(rows) { if (!resting && !isOff()) sky.show(own.read(rows)); },
    // Replay shows the past: nothing flies over it.
    rest(on) {
      if (on === resting) return;
      resting = on;
      if (on) { close(); sky.clear(); }
    },
    // To another page: the reaction stays picked, but what flies here stays behind.
    leave() { letGo(); sender.drop(); sky.clear(); },
  };
}
