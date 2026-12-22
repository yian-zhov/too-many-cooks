// Texts for the tests of public/text-delta.js and server/merge.mjs: random ones that can be had again, and hostile ones.
function dice(seed) {
  let s = seed;
  return (n) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n); };
}

const BITS = ["a", "b", "let", " ", " ", "\n", "\n", "\r\n", "{", "}", ";", "1", "2.5", "😀", "😁", "\ud83d", "\ude00", "字", "改", "$&"];

export function rollsOf(seed) {
  const roll = dice(seed);
  const text = (most = 30) => Array.from({ length: roll(most) }, () => BITS[roll(BITS.length)]).join("");
  // The same text with one to three places changed.
  const change = (from) => Array.from({ length: 1 + roll(3) }).reduce((now) => {
    const at = roll(now.length + 1);
    return now.slice(0, at) + text(4) + now.slice(at + roll(5));
  }, from);
  return { roll, text, change };
}

const SIZE = 40_000;
const fill = (seed, ...bits) => {
  const roll = dice(seed);
  let text = "";
  while (text.length < SIZE) text += bits[roll(bits.length)];
  return text.slice(0, SIZE);
};
const numbered = (order) => Array.from({ length: 6000 }, (_, i) => `w${order(i)}`).join("\n").slice(0, SIZE);
const three = (make) => [make(1), make(2), make(3)];

// Three versions each: before, live, new. None of them shares much with the others.
export const HOSTILE = {
  "two signs at random": three((i) => fill(i, ",", ".")),
  "two short lines at random": three((i) => fill(i, ",\n", ".\n")),
  "newlines and signs": three((i) => fill(i, "\n", ",", ".")),
  "mostly one sign": three((i) => fill(i, ...",".repeat(60), ".")),
  "one sign, other lengths": [",".repeat(SIZE), ",".repeat(SIZE / 2), `${",".repeat(SIZE - 1)}.`],
  "nothing in common": [",".repeat(SIZE), ".".repeat(SIZE), ";".repeat(SIZE)],
  "all lines unique, turned round": [numbered((i) => i), numbered((i) => 6000 - i), numbered((i) => (i * 7) % 6000)],
  "all lines unique, none shared": three((i) => numbered((n) => n + i * 10_000)),
  "eight hopeless stretches": three((i) => Array.from({ length: 8 }, (_, k) => `${fill(i * 10 + k, ",", ".").slice(0, SIZE / 8 - 8)}\nstop${k}\n`).join("")),
  "one word": three((i) => fill(i, "a", "b")),
  "emoji and Han": three((i) => fill(i, "字", "改", "😀", "😁")),
};
