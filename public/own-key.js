// Finds API keys in what is about to leave this browser: anything shaped like one, and the player's own, also in the usual disguises.
//
// Whoever is refused learns something. If four letters of the key were enough for that, a piece could find out the whole key by trying.
// So only parts of 20 letters count. At least 60 bits of those are random, and no piece gets that many tries.
import { keyEndIn, textsIn } from "./key-shape.js";

const PART = 20, GRAM = 10, MOST_TAILS = 200, TAIL = 200;

const plain = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const turned = (text) => [...text].reverse().join("");
const hex = (text) => [...text].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
// A text looks different in base64 depending on where in it the key begins. The ends depend on what is beside it, so they are left out.
const base64 = (text) => [0, 2, 3].map((skip, before) => plain(btoa("\0".repeat(before) + text).slice(skip, -4)));

function partsOf(texts, size) {
  const windows = (text, n) => Array.from({ length: Math.max(0, text.length - n + 1) }, (_, i) => text.slice(i, i + n));
  const all = texts.flatMap((text) => windows(text, size));
  return { size, all: new Set(all), grams: new Set(all.flatMap((part) => windows(part, GRAM))) };
}
// Each part of the key holds a whole gram at a multiple of its length, so only those places are looked at.
function hasPart(text, { size, all, grams }) {
  for (let at = 0; at + GRAM <= text.length; at += GRAM) {
    if (!grams.has(text.slice(at, at + GRAM))) continue;
    for (let from = Math.max(0, at + GRAM - size); from <= at && from + size <= text.length; from++) if (all.has(text.slice(from, from + size))) return true;
  }
  return false;
}
// Uppercase and lowercase, dashes and spaces make no difference to any of these.
function disguisesOf(keys) {
  const each = (make) => keys.filter((key) => /^[\x21-\x7e]+$/.test(key)).flatMap((key) => [key, turned(key)]).flatMap(make).flatMap((text) => [text, turned(text)]);
  return [partsOf(each(plain), PART), partsOf(each(hex), 2 * PART), partsOf(each(base64), Math.ceil((4 * PART) / 3))];
}

const letterOf = (n) => (n >= 33 && n <= 126 ? String.fromCharCode(n) : "");

// `keys()` gives the keys this browser has.
export function createWatch({ keys }) {
  let known = null, forms = [];
  const tails = new Map(); // sender -> the end of what it sent before, as texts and as numbers that may stand for letters

  function finds(before, text) {
    if (!text) return false;
    if (keyEndIn(before + text) > before.length) return true;
    const last = plain(before), next = plain(text);
    return forms.some((form) => hasPart(last.slice(-(form.size - 1)) + next, form));
  }

  return {
    // `from` is a sender whose messages may be parts of one text.
    stops(value, from = null) {
      const now = JSON.stringify(keys());
      if (now !== known) { known = now; forms = disguisesOf(JSON.parse(now)); }
      const texts = textsIn(value), letters = textsIn(value, letterOf);
      const [words, codes] = tails.get(from) ?? ["", ""], said = texts.join(""), spelled = letters.length > texts.filter(Boolean).length ? letters.join("") : "";
      if (from !== null) {
        if (tails.size >= MOST_TAILS && !tails.has(from)) tails.clear(); // The names come from the crowd.
        tails.set(from, [(words + said).slice(-TAIL), (codes + spelled).slice(-TAIL)]);
      }
      return texts.some((text) => keyEndIn(text) > 0) || finds(words, said) || finds(codes, spelled);
    },
  };
}
