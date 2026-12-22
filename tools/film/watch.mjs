// What is looked at while the film runs, and what is made of it. Nothing in here changes the page.

// Runs in the stage of the one who types. Writes down once per frame:
// [time, field has the focus, characters in it, seconds left, angle of the plate, box of the plate on the stage]
export function watchStage() {
  const rows = (globalThis.filmRows = []), blurs = (globalThis.filmBlurs = []), ticks = (globalThis.filmTicks = []);
  const piece = (name) => document.querySelector(`.page>.piece[data-name="${name}"]:not(.coming)>.inside`);
  const read = () => {
    const [book, pot, plate] = ["guestbook", "timer", "dumplings"].map(piece);
    const field = book?.shadowRoot.querySelector("textarea"), [min, sec] = (pot?.shadowRoot.querySelector(".left").textContent || "NaN:NaN").split(":").map(Number);
    const { x, y, width, height } = plate?.getBoundingClientRect() ?? {};
    rows.push([performance.timeOrigin + performance.now(), Boolean(field) && document.hasFocus() && book.shadowRoot.activeElement === field, field?.value.length ?? null, min * 60 + sec, Number(plate?.dataset.angle ?? NaN), [x, y, width, height]]);
    requestAnimationFrame(read);
  };
  // The focus may go from the field of one version straight to that of the next, but never to nothing.
  addEventListener("focusout", (e) => { if (!e.relatedTarget) blurs.push(performance.timeOrigin + performance.now()); }, true);
  requestAnimationFrame(read);
  setInterval(() => ticks.push(performance.now()), 50); // The browser's own timer, to tell a slow machine from a slow site.
}

// Runs in the site itself: when each prompt was first to be seen in the list, and in which part of it.
export function watchList() {
  const seen = (globalThis.filmSeen = {});
  const look = () => {
    for (const part of ["going", "log"]) for (const q of document.querySelectorAll(`#${part} q`)) (seen[q.textContent] ??= {})[part] ??= Date.now();
  };
  look();
  new MutationObserver(look).observe(document.getElementById("feed"), { childList: true, subtree: true, characterData: true });
}

const round = (n, digits = 2) => Number(n.toFixed(digits));
const median = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];
const SPEED = 0.9, LATE_S = 0.25, LEAP_S = 0.5; // The plate, in radians a second. How far the clock may be off, and go on from one picture to the next.

// `run` is what record() in film.mjs has gathered. Returns [{ name, ok, saw }].
export function judge({ rows, blurs, ticks, seen, typed, sentence, notes, other, history, changes, errors, sentAt, frames }) {
  const until = rows.filter(([at]) => at <= sentAt), text = notes.at(-1)?.text ?? "";
  const lost = rows.filter(([, focused]) => !focused).length;
  const shrunk = until.filter(([, , length], i) => i && length < until[i - 1][2]).length;
  const ends = rows.map(([at, , , left]) => at / 1000 + left), end = median(ends), worst = Math.max(...ends.map((e) => Math.abs(e - end)));
  const leap = Math.max(...rows.slice(1).map(([, , , left], i) => Math.abs(rows[i][3] - left)));
  const steps = rows.slice(1).map(([at, , , , angle], i) => ({ dt: (at - rows[i][0]) / 1000, by: angle - rows[i][4] }));
  const jumps = steps.filter(({ dt, by }) => !(by >= 0 && by <= SPEED * (dt + 0.12)));
  const whole = (rows.at(-1)[0] - rows[0][0]) / 1000, turned = rows.at(-1)[4] - rows[0][4];
  const put = changes.map(({ prompt }) => history.filter((row) => row.t === "put" && row.prompt === prompt));
  const gaps = frames.slice(1).map((at, i) => at - frames[i]), back = history.filter((row) => row.why), rate = frames.length / ((frames.at(-1) - frames[0]) / 1000);
  const check = (name, ok, saw) => ({ name, ok: Boolean(ok), saw });
  return [
    check("characters typed = characters sent", typed === sentence.length && text === sentence, `typed ${typed}, in the guestbook ${text.length}, same text: ${text === sentence}`),
    check("nothing vanished from the field while typing", shrunk === 0, `${shrunk} of ${until.length} looks showed fewer characters than before`),
    check("another person has the sentence, too", other.includes(sentence), `${other.length} notes on that screen`),
    check("the focus was never lost", lost === 0 && blurs.length === 0, `${lost} of ${rows.length} looks without it, ${blurs.length} times to nothing`),
    check("the countdown never jumped", worst <= LATE_S && leap <= LEAP_S, `at most ${round(worst)} s away from a steady clock and ${round(leap)} s from one look to the next, ${rows.length} looks; the browser's own timer once stood still for ${round(longest(ticks) / 1000)} s`),
    check("the angle went on without a jump", jumps.length === 0 && turned > SPEED * whole * 0.6, `${jumps.length} jumps, ${round(turned)} rad in ${round(whole, 1)} s, longest stop ${round(longestStop(rows))} s`),
    check(`all ${changes.length} changes are in the history`, put.every((found) => found.length === 1), `${put.filter((found) => found.length === 1).length} there, over ${put.flatMap(([row]) => row?.mixed?.over ?? []).length} covered places`),
    check("none of them was taken back", back.length === 0, back.map(({ name, why }) => `${name}: ${why}`).join(", ") || "none"),
    check("every prompt was to be seen in the list", changes.every(({ prompt }) => seen[prompt]?.log), changes.filter(({ prompt }) => !seen[prompt]?.log).map(({ prompt }) => prompt).join(", ") || "all"),
    check("no errors in any page", errors.length === 0, errors.slice(0, 5).join(" | ") || "none"),
    check("at least 30 pictures a second", rate >= 30, `${round(rate, 1)} a second, longest gap ${Math.round(longest(frames))} ms, ${gaps.filter((gap) => gap > 100).length} gaps over 100 ms`),
  ];
}
const longest = (times) => Math.max(0, ...times.slice(1).map((at, i) => at - times[i]));
function longestStop(rows) {
  let since = rows[0][0], most = 0;
  rows.forEach(([at, , , , angle], i) => { if (i && angle !== rows[i - 1][4]) since = at; most = Math.max(most, at - since); });
  return most / 1000;
}
