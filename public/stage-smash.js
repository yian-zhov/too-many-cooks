// A piece that is pushed out breaks and flies apart. What flies is a copy that cannot run anything:
// the piece itself, with its script, its frames and its sounds, is gone before the first shard moves.
const SMASH_MS = 800; // The style sheet's animation is over by then.
const SHARDS = 8, ALL_SHARDS = 24; // for one piece, and for all that leave at the same moment
const HEAVY = 300; // elements
const LEFT_OUT = new Set(["script", "iframe", "object", "embed", "audio", "video", "link"]);

// A copy of a canvas as it looks now.
export function pictureOf(canvas) {
  const picture = canvas.cloneNode();
  if (canvas.width && canvas.height) picture.getContext("2d").drawImage(canvas, 0, 0);
  return picture;
}

// A point on the edge of the unit box, `u` of the way around it: 0 is one corner, 1 the next.
function edge(u) {
  const side = Math.floor(u) % 4, k = u % 1;
  return [[k, 0], [1, k], [1 - k, 1], [0, 1 - k]][side];
}

// Cuts the box into `count` slices around the point where it was hit.
export function slices(count, [x, y], turn) {
  return Array.from({ length: count }, (_, i) => {
    const from = turn + (i * 4) / count, to = turn + ((i + 1) * 4) / count;
    const corners = [1, 2, 3, 4, 5, 6, 7, 8].filter((u) => u > from && u < to).map(edge);
    return [[x, y], edge(from), ...corners, edge(to)];
  });
}

// An animation or a missing picture would call a handler, and that is code.
function silence(el) {
  for (const name of el.getAttributeNames()) if (/^on|^autofocus$/i.test(name)) el.removeAttribute(name);
  return el;
}

function copyInto(host, root, pictures) {
  const shadow = host.attachShadow({ mode: "open" });
  shadow.adoptedStyleSheets = root.adoptedStyleSheets;
  shadow.append(...[...root.childNodes].map((node) => node.cloneNode(true)));
  const canvases = [...pictures];
  for (const el of [...shadow.querySelectorAll("*")]) {
    if (LEFT_OUT.has(el.localName)) el.remove();
    else if (el.localName === "canvas") el.replaceWith(silence(pictureOf(canvases.shift())));
    else silence(el);
  }
}

// Call it while the piece is still there. Returns what to put in its place on the page.
function wreckOf({ outer, root }, most) {
  const wreck = Object.assign(document.createElement("div"), { className: "wreck", inert: true });
  wreck.style.cssText = outer.style.cssText;
  const canvases = [...root.querySelectorAll("canvas")], heavy = canvases.length > 0 || root.querySelectorAll("*").length > HEAVY;
  const hit = [0.35 + Math.random() * 0.3, 0.35 + Math.random() * 0.3];
  const count = Math.min(most, heavy ? 3 : SHARDS);
  for (const points of slices(count, hit, Math.random())) {
    const shard = Object.assign(document.createElement("div"), { className: "shard" }), inside = Object.assign(document.createElement("div"), { className: "inside" });
    const [mx, my] = [0, 1].map((axis) => points.reduce((sum, p) => sum + p[axis], 0) / points.length);
    const far = Math.hypot(mx - hit[0], my - hit[1]) || 1, whole = count === 1;
    const [dx, dy] = whole ? [Math.random() < 0.5 ? -1 : 1, 0.6] : [(mx - hit[0]) / far, (my - hit[1]) / far];
    if (!whole) shard.style.clipPath = `polygon(${points.map((p) => p.map((n) => `${(n * 100).toFixed(1)}%`).join(" ")).join()})`;
    shard.style.transformOrigin = `${mx * 100}% ${my * 100}%`;
    shard.style.setProperty("--dx", `${dx * (16 + Math.random() * 14)}vmax`);
    shard.style.setProperty("--dy", `${dy * (16 + Math.random() * 14)}vmax`);
    shard.style.setProperty("--spin", `${(Math.random() - 0.5) * 160}deg`);
    copyInto(inside, root, canvases);
    shard.append(inside);
    wreck.append(shard);
  }
  return wreck;
}

// `later` is the browser's setTimeout, taken before any of the crowd's code could replace it.
export function createSmash({ later }) {
  return {
    copy: (pieces) => pieces.map((m) => wreckOf(m, Math.max(1, Math.floor(ALL_SHARDS / pieces.length)))),
    fly(wrecks, page) {
      page.append(...wrecks);
      if (wrecks.length) later(() => wrecks.forEach((wreck) => wreck.remove()), SMASH_MS);
    },
  };
}
