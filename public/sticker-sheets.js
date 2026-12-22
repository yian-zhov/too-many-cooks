// The stickers in the air, each as one canvas with all the pictures of its round. The pictures are computed (see sticker-film.js), never a
// moving image that a canvas might not move. A fixed number of sheets is kept, so a crowd with many stickers cannot fill the memory.
import { film, FRAMES, pictureOf } from "./sticker-film.js";

export const SIDE = 128, COLUMNS = 6, MOST_SHEETS = 16; // 16 sheets of 24 pictures take about 25 MB
const RESTING_MS = 1000; // Only a sticker that has not been drawn for this long gives up its sheet.

async function drawSheet(pictures) {
  const images = await Promise.all(pictures.map(async (svg) => {
    const image = new Image();
    image.src = pictureOf(svg);
    await image.decode();
    return image;
  }));
  const canvas = document.createElement("canvas"), pen = canvas.getContext("2d");
  canvas.width = SIDE * COLUMNS; canvas.height = SIDE * Math.ceil(FRAMES / COLUMNS);
  images.forEach((image, i) => pen.drawImage(image, (i % COLUMNS) * SIDE, Math.floor(i / COLUMNS) * SIDE, SIDE, SIDE));
  return canvas;
}

// `load(id)` resolves to the drawing. `draw(pictures)` is for tests.
export function createSheets({ load, draw = drawSheet }) {
  const sheets = new Map(); // id -> { canvas, loop, usedAt }; the canvas is null until it is drawn, and stays so if it cannot be

  async function open(id, t) {
    const sheet = { canvas: null, loop: 1, usedAt: t };
    sheets.set(id, sheet);
    try {
      const art = await load(id), canvas = await draw(film(art, SIDE));
      Object.assign(sheet, { canvas, loop: art.loop });
    } catch (e) {
      console.warn(`sticker ${id}: ${e.message}`);
    }
  }

  // Room for one more, or false if all sheets are in use right now.
  function makeRoom(t) {
    if (sheets.size < MOST_SHEETS) return true;
    const [id, { usedAt }] = [...sheets].reduce((a, b) => (b[1].usedAt < a[1].usedAt ? b : a));
    if (t - usedAt < RESTING_MS) return false;
    sheets.delete(id);
    return true;
  }

  return {
    drop: (id) => sheets.delete(id),
    // The picture for a sticker that has been in the air for `age` ms, as [canvas, x, y, side], or null while there is none.
    at(id, age, t) {
      const sheet = sheets.get(id);
      if (!sheet) { if (makeRoom(t)) open(id, t); return null; }
      sheet.usedAt = t;
      if (!sheet.canvas) return null;
      const i = Math.floor((age / 1000 / sheet.loop) * FRAMES) % FRAMES;
      return [sheet.canvas, (i % COLUMNS) * SIDE, Math.floor(i / COLUMNS) * SIDE, SIDE];
    },
    // Called when a sticker is picked, so that it is there for the first throw. One that could not be drawn is asked for again.
    ready(id, t) {
      if (sheets.get(id)?.canvas) return;
      if (sheets.delete(id) || makeRoom(t)) open(id, t);
    },
  };
}
