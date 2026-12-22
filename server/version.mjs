// One version of a piece, in the words browsers are told it in: its rev to those who hold it, its box as well if it was only moved, what is new of its text to those who
// hold an older one, all of it to everyone else. Made from what browsers may see, so server code is not in here to begin with.
import { textDelta } from "../public/text-delta.js";
import { shownPiece } from "./world.mjs";

export function createVersion(piece, diff = textDelta) {
  const { html, ...rest } = shownPiece(piece), { rev, box, placed } = rest;
  const whole = JSON.stringify({ ...rest, html }), known = JSON.stringify({ rev }), moved = JSON.stringify({ rev, box, placed });
  const ways = new Map(); // rev of an older version -> what leads from there to here, worked out once

  // The shorter of the two. public/incoming.js puts the text back together.
  function wayFrom(old) {
    const { delta, bytes, whole: all } = diff(old.html, html), more = `"from":${old.rev},"delta":`.length - `"html":`.length;
    return bytes + more < all ? JSON.stringify({ ...rest, from: old.rev, delta }) : whole;
  }

  return {
    rev, placed, html,
    // `held` is the version of this piece the browser has, or undefined. The answer is JSON.
    since(held) {
      if (!held) return whole;
      if (held.rev === rev) return held.placed === placed ? known : moved;
      if (!ways.has(held.rev)) ways.set(held.rev, wayFrom(held));
      return ways.get(held.rev);
    },
  };
}
