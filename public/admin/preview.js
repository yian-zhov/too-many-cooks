// Shows what strangers made, and only on request. Their code runs in the stage: a frame of another origin without the rights of this one,
// which has no network, no cookie and no way to this page but messages. Nothing it says makes this page do more than what is listed below.
import { createLibrary } from "../libs.js";
import { THEME } from "../place.js";
import { film, pictureOf } from "../sticker-film.js";
import { el } from "./draw.js";

const HANG_MS = 8000, PICTURE_PX = 96;
const NOTHING = { enter: null, past: true, after: [], changed: [], split: 50, duels: [], previews: [], no: 1 };

const openLibrary = createLibrary(async (path) => {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return res.text();
});

// A theme is only to be seen on something.
const SAMPLE = `<h1>A title</h1><p>Some text with <a href="#">a link</a> and <code>code</code>.</p><button>A button</button> <input placeholder="A field"> <select><option>A choice</select><ul><li>One<li>Two</ul><table><tr><th>A<th>B<tr><td>1<td>2</table>`;
// `past` keeps its scripts away from shared data, as in a replay.
function sheetFor({ id, html, pieces: [{ page, name, box, rev }] }) {
  const it = { page, name, box, rev, html, jobId: id, run: id };
  return { ...NOTHING, page, pieces: name === THEME ? [it, { ...it, name: "sample", html: SAMPLE }] : [it] };
}

export const canShow = ({ kind, html }) => kind === "sticker" || html !== null;

// `onHang()` is told when a preview no longer answers, and closes it.
export function createPreview({ home, stage, onHang }) {
  let frame = null, sheet = null, lastBeat = 0;
  let stageNo = Math.floor(Math.random() * 1e9); // A new origin each time, so that a stuck process is never met again.

  function close() {
    frame = sheet = null;
    home.replaceChildren();
  }

  function showPiece(item) {
    sheet = sheetFor(item);
    lastBeat = performance.now();
    // Inert at first: neither a click nor the Tab key gets in, and its code cannot take the keyboard.
    frame = el("iframe", { sandbox: "allow-scripts", inert: true, title: "Preview of what was reported" });
    frame.src = `${stage.replace("{n}", stageNo++)}/stage`;
    home.replaceChildren(frame);
  }
  // Every moment of it as a picture, because what is wrong may show for only one.
  function showSticker({ art }) {
    const pictures = [...new Set(film(art, PICTURE_PX))];
    home.replaceChildren(el("div", { className: "film" }, ...pictures.map((svg, i) => el("img", { src: pictureOf(svg), alt: `Picture ${i + 1} of ${pictures.length}`, width: PICTURE_PX, height: PICTURE_PX }))));
  }

  async function lend(name) {
    const asker = frame, message = await openLibrary(name);
    if (asker === frame) asker.contentWindow.postMessage(message, "*");
  }

  addEventListener("message", ({ source, data }) => {
    if (!frame || source !== frame.contentWindow || !data) return;
    lastBeat = performance.now();
    const tell = (message) => source.postMessage(message, "*");
    if (data.ready) tell(sheet);
    if (data.running) tell({ go: data.running });
    if (data.lib) lend(data.lib);
  });
  setInterval(() => {
    if (document.hidden) lastBeat = performance.now();
    if (!frame || performance.now() - lastBeat < HANG_MS) return;
    onHang();
  }, 500);
  document.addEventListener("visibilitychange", () => { lastBeat = performance.now(); });

  return { close, show: (item) => (item.kind === "sticker" ? showSticker : showPiece)(item), allowUse: (on) => { frame.inert = !on; } };
}
