// What the API keys of the providers on the menu look like. The stage, the main page and the server all go by this list.
// DeepSeek: "sk-" and 32 characters, and others make keys that begin like it. Gemini: "AQ." and 50, the only kind Google hands out since
// the middle of 2026, or "AIza" and 35, the kind before. A placeholder such as sk-xxxxxxxx has no digits and is no key. One in 4,700 of the
// "AQ." keys has none either, but no word has 40 letters.
// On the stage this runs beside the crowd's code, which can replace every method there is. So nothing is looked up when it runs:
// what it needs is taken at the start, before that code.
const callNative = Reflect.apply, execNative = RegExp.prototype.exec;
const SOME_DIGIT = "(?=[A-Za-z_-]*[0-9]|[A-Za-z_-]{40})";
const KEY_SHAPES = { // what may not stand before it, what it looks like, the flags, and what more it must have to be seen in a word
  deepseek: ["(?<![a-z0-9])", "sk-(?:[a-z0-9]{1,8}-){0,3}(?=(?:[a-z_]*[0-9]){2})", "[a-z0-9_]", "i", "(?=[a-f0-9]{16}|(?:[a-z_]*[0-9]+[a-z_]+){3}[0-9])"],
  gemini: ["(?<![A-Za-z0-9])", `(?:AIza|AQ\\.${SOME_DIGIT})`, "[A-Za-z0-9_-]", "", "(?=[A-Z0-9_-]*[a-z])(?=[a-z0-9_-]*[A-Z])(?=(?:[WASDQERFwasdqerf1-9]*[B-CG-PT-VX-Zb-cg-pt-vx-z0_-]){4})"],
};
export const SHAPED = Object.keys(KEY_SHAPES);
const shapesOf = (least, { inWord = false, more = "" } = {}) => SHAPED.map((id) => {
  const [before, start, letter, flags, mixed] = KEY_SHAPES[id];
  return new RegExp(`${inWord ? "" : before}${start}${inWord ? mixed : ""}${letter}{${least},}`, flags + more);
});
// A key as a whole, and enough of one to be sure while it is still being typed. More than 60 random bits are missing then.
const [wholeA, wholeB] = shapesOf(20), [startA, startB] = shapesOf(12), everyKey = shapesOf(20, { more: "g" });
// What is typed or pasted bit by bit has no beginning: the letters before it may have gone into a game. So a key may follow right on a letter
// there, and more of it has to be seen, because "disk-" and "FAQ." end like the beginning of one. After "disk-encryption2024" come the letters
// that steer a game and the digits that pick a tool. So it must also be mixed like a key: for "sk-" 16 hexadecimal digits, as DeepSeek has them,
// or digits in four places; for "AQ." small and capital letters, and four of those that games hardly use.
const [runA, runB] = shapesOf(16, { inWord: true });

const findIn = (a, b, text) => callNative(execNative, a, [text]) ?? callNative(execNative, b, [text]);
// The beginning of a key in this text, or "".
export const keyStartIn = (text) => findIn(startA, startB, text)?.[0] ?? "";
export const keyRunIn = (text) => findIn(runA, runB, text)?.[0] ?? "";
export const holdsKey = (text) => findIn(wholeA, wholeB, text) !== null;
// Where the first key in this text ends, or 0.
export function keyEndIn(text) {
  const found = findIn(wholeA, wholeB, text);
  return found ? found.index + found[0].length : 0;
}

// The rest is for the main page and the server, where only our own code runs.
export const withoutKeys = (text) => everyKey.reduce((left, shape) => left.replace(shape, "[key]"), text);
// Every text in some plain data, names included, in the order it is written. `ofNumber` may make a text of a number.
export function textsIn(value, ofNumber = () => "") {
  const texts = [], rest = [value];
  while (rest.length) { // Not by calling itself: the data may be nested as deep as it likes.
    const one = rest.pop();
    if (typeof one === "string") texts.push(one);
    else if (typeof one === "number") texts.push(ofNumber(one));
    else if (one && typeof one === "object") for (const part of (Array.isArray(one) ? one : Object.entries(one).flat()).toReversed()) rest.push(part);
  }
  return texts;
}
// The fixed beginnings of a key at the end of this text: [a whole one, with or without letters after it, one that is not whole yet], each may be "".
// Both, because a key that ends in "A" or was typed twice in a row looks like either.
const STARTS = ["sk-", "AIza", "AQ."], PARTS = STARTS.flatMap((start) => [3, 2, 1].filter((n) => n < start.length).map((n) => start.slice(0, n)));
export const leadIn = (text) => [/.*(sk-|AIza|AQ\.)[A-Za-z0-9_-]*$/s.exec(text)?.[1] ?? "", PARTS.find((part) => text.endsWith(part)) ?? ""];
export const saysKey = (value) => textsIn(value).some(holdsKey);
