// What the model is sent, under a fixed budget however full the page and however long the past. Pure text, no I/O.
// Every part has its own share, in tokens as tokensOf counts them, and the shares add up to the budget.
// What does not fit is cut in the part it belongs to: a line of the list shrinks to its name, older requests go before newer ones.
// Only the piece that is being changed is never cut; server/patch.mjs keeps pieces small enough.
import { idOf, THEME } from "../public/place.js";
import { coversAll, drawsOf } from "./cover.mjs";
import { sourceOf } from "./edits.mjs";
import { MOVE_RULES, SYSTEM, THEME_RULES } from "./instructions.mjs";
import { movableOn } from "./moves.mjs";
import { outlineOf } from "./outline.mjs";
import { tokensOf } from "./tokens.mjs";
import { TRIAGE_RULES } from "./triage.mjs";

const SHARES = { list: 2000, pages: 500, past: 1100, faults: 1000, before: 3000, need: 8000, answer: 17_000, error: 2700, now: 16_200 };
export const TRIAGE_BUDGET = 5700;
export const WRITE_BUDGET = 32_000;
export const MEND_BUDGET = 68_200; // a second try holds all of the first request and its answer, and the newest code if that has changed

export const sizeOf = (messages) => messages.reduce((n, m) => n + tokensOf(m.content), 0);

const quote = JSON.stringify; // Strangers wrote it: quoted, it stays on one line and cannot pass for ours.
const short = (text, most) => quote(text.length > most ? `${text.slice(0, most)}…` : text);

// The first lines that fit into the share.
function fit(lines, share) {
  let used = 0;
  const end = lines.findIndex((line) => (used += tokensOf(line) + 1) > share);
  return end < 0 ? lines : lines.slice(0, end);
}

// As much of a text as fits into a share.
function cut(text, share) {
  let end = text.length;
  while (tokensOf(text.slice(0, end)) > share) end = Math.floor(end * 0.9);
  return text.slice(0, end);
}

const newestFirst = (list) => list.toSorted((a, b) => b.rev - a.rev);

// The other pages by the names of their pieces, the busiest lately first.
function otherPages(pieces, page) {
  const others = Object.groupBy(newestFirst(Object.values(pieces).filter((p) => p.page !== page)), (p) => p.page);
  const lines = Object.entries(others).map(([name, list]) => `${name}: ${list.map((p) => p.name).join(", ")}`);
  if (!lines.length) return "There are no other pages.\n";
  const shown = fit(lines, SHARES.pages);
  return `Other pages and their pieces:\n${shown.join("\n")}\n${shown.length < lines.length ? `and ${lines.length - shown.length} more pages\n` : ""}`;
}

const lineFor = ({ name, box, html, code, notes, prompt }) => (name === THEME
  ? `${name}, the look of the insides of all pieces, ${notes?.is ? `${quote(notes.is)}, ` : ""}last request: ${short(prompt ?? "", 80)}`
  : `${name} [${box}]${coversAll({ box, html }) ? ", covers the whole screen and hides what is behind it" : ""}${drawsOf(html) ? `, ${drawsOf(html)}` : ""}, ${html.length + (code?.length ?? 0)} characters${code ? ", with server code" : ""}, ${notes?.is ? `${quote(notes.is)}, ` : ""}last request: ${short(prompt ?? "", 80)}`);

// One line for each piece of the page, the newest first.
function listOf(pieces, page, except) {
  const all = newestFirst(Object.values(pieces).filter((p) => p.page === page && p.name !== except));
  if (!all.length) return except ? "There is nothing else on this page.\n" : `Page "${page}" is empty now.\n`;
  const shown = fit(all.map(lineFor), SHARES.list - tokensOf(all.map((p) => p.name).join(", ")));
  const rest = all.slice(shown.length).map((p) => p.name);
  return `${except ? "Also on" : "On"} page "${page}", the newest first:\n${shown.map((line) => `${line}\n`).join("")}${rest.length ? `and ${rest.join(", ")}\n` : ""}`;
}

function pastLines(title, past, place) {
  const lines = past.map(({ prompt, mine, page, name, result }, i) => (
    `${past.length - i === 1 ? "last" : `${past.length - i} ago`}${place ? `, ${name ? `${page}/${name}` : page}` : mine ? ", the visitor" : ", someone else"}: ${short(prompt, 160)} -> ${result}`));
  return lines.length ? `${title}\n${fit(lines.toReversed(), SHARES.past).toReversed().join("\n")}\n` : "";
}

export const triageMessages = ({ prompt, page, pieces, past }) => [
  { role: "system", content: TRIAGE_RULES },
  { role: "user", content: `${otherPages(pieces, page)}The visitor is on page "${page}". ${listOf(pieces, page)}${pastLines("What this visitor asked for lately, oldest first:", past, true)}Request: ${prompt}` },
];

const block = (title, source) => `${title}\n--- code ---\n${source}\n--- end of code ---\n`;

const KIND = {
  bug: "Something they had or asked for does not work. Find the cause in the code and work it through with real numbers, step by step, before you write. Then check that whatever worked before still does.\n",
  feature: "Everything that works now has to go on working.\n",
  look: "Change nothing about how it works.\n",
  new: "",
};

// `before` is what the last answer to this same request was, if the visitor says that it did not help.
const DID_NOT_HELP = "This same request was answered a moment ago, and the visitor says that it did not help.";
const beforeText = (before) => (before === undefined ? "" : `${DID_NOT_HELP} ${before ? `What was changed then is in the code above now:\n${before.slice(0, SHARES.before - 100)}\n` : "The code above was written then.\n"}Do not trust that answer. Look for another cause and check it with real numbers.\n`);

function subject({ plan, old }) {
  const { page, target, box } = plan;
  if (!old) return `You make a new piece: ${quote({ page, target, box })}\n`;
  const { is = "", keep = "", open = "" } = old.notes ?? {};
  return `${block(`You change this piece: ${quote({ page, target, box })}`, sourceOf(old))}Its notes so far: ${quote({ is, keep, open })}\n`;
}

function neededCode(plan, pieces, room) {
  let left = Math.min(SHARES.need, room);
  return plan.need.map((id) => {
    const text = block(`For reading only, the piece ${id}:`, sourceOf(pieces[id]));
    if (tokensOf(text) > left) return `The code of ${id} is too long to be shown.\n`;
    left -= tokensOf(text);
    return text;
  }).join("");
}

const AGAIN = "Nothing of it was kept: the code is still as it was shown to you at first. Write the whole answer again with this put right, in the same format.";
// `kind` says what was wrong: "code" cannot be used, "failed" did not hold when it was played, "check" is a good change with a bad check,
// "merged" does not go together with `live`, the version that has come up since.
const mendText = ({ kind, error, live }) => ({
  code: `Your answer was tried and cannot be used. ${cut(error, SHARES.error - 200)}\n${AGAIN}`,
  failed: `Your answer runs, but it does not do what the visitor wants yet, or it broke something. ${cut(error, SHARES.error - 200)}\n${AGAIN} Write a check again, too.`,
  check: `${cut(error, SHARES.error - 200)}\nAnswer with the line of JSON and only a new <script type="check">: your change is then kept exactly as you wrote it. Write the whole answer again only if you now see that the change itself is wrong.`,
  merged: live && `While you wrote, someone else has changed this piece, and your change does not go together with theirs. ${cut(error, SHARES.error - 200)}\n${block("This is the code of the piece now, with their change and without yours:", sourceOf(live))}Make your change to this code, and keep theirs. Write the whole answer again, in the same format; edits are searched for in this code.`,
})[kind];

const askedFor = ({ plan, prompt }) => `What they mean: ${plan.request.replace(/\s+/g, " ")}\nRequest: ${prompt}`;

// How each of these pieces is built, never its code. At most about 330 tokens a line, so a full page takes under 9000.
const outlines = (list) => newestFirst(list).map(({ name, box, html, notes, prompt }) => (
  `${name} [${box}]${coversAll({ box, html }) ? ", covers the whole screen" : ""}, ${notes?.is ? quote(notes.is) : `made for ${short(prompt ?? "", 80)}`}, ${quote(outlineOf(html))}\n`)).join("");

function aboutMove({ prompt, plan, pieces, past, before }) {
  const again = before === undefined ? "" : `${DID_NOT_HELP} The answer was:\n${before.slice(0, SHARES.before - 100)}\nThe boxes above are those after it.\n`;
  return [MOVE_RULES, `The pieces on page "${plan.page}", the newest first:\n${outlines(movableOn(pieces, plan.page))}${pastLines("What was moved on this page lately, oldest first:", past.piece, false)}${again}${askedFor({ plan, prompt })}`];
}

function aboutTheme({ prompt, plan, pieces, past, before }) {
  const old = pieces[idOf(plan.page, THEME)], { is = "", keep = "", open = "" } = old?.notes ?? {};
  const now = old ? `${block("This is the theme of the page now:", sourceOf(old))}Its notes so far: ${quote({ is, keep, open })}\n` : "The page has no theme yet: write a whole <style>.\n";
  const list = Object.values(pieces).filter((p) => p.page === plan.page && ![THEME, "effects"].includes(p.name));
  return [THEME_RULES, `${list.length ? `The pieces on page "${plan.page}", the newest first:\n${outlines(list)}` : `Page "${plan.page}" is empty now.\n`}${now}${pastLines("Earlier requests about the theme, oldest first:", past.piece, false)}${beforeText(before)}${askedFor({ plan, prompt })}`];
}

function aboutPiece({ prompt, plan, pieces, past, faults, before }) {
  const old = pieces[idOf(plan.page, plan.target)];
  const top = subject({ plan, old });
  const thrown = fit(faults.map((f) => quote(f)), SHARES.faults);
  const rest = [
    listOf(pieces, plan.page, plan.target), otherPages(pieces, plan.page),
    pastLines("Earlier requests about this piece, oldest first:", past.piece, false),
    thrown.length ? `Errors its browser script threw:\n${thrown.join("\n")}\n` : "",
    beforeText(before), KIND[plan.kind], plan.think && plan.target !== "effects" ? "End your answer with a check.\n" : "", askedFor({ plan, prompt }),
  ].join("");
  const room = WRITE_BUDGET - 100 - [SYSTEM, top, rest].reduce((n, text) => n + tokensOf(text), 0);
  return [SYSTEM, `${top}${neededCode(plan, pieces, room)}${rest}`];
}

// `fix` is what the model answered before and what was wrong with it.
export function writeMessages({ fix, ...order }) {
  const { action, target } = order.plan, about = action === "move" ? aboutMove : target === THEME ? aboutTheme : aboutPiece;
  const [system, user] = about(order);
  return [
    { role: "system", content: system },
    { role: "user", content: user },
    ...(fix ? [
      { role: "assistant", content: fix.answer.slice(0, tokensOf(fix.answer) > SHARES.answer ? SHARES.answer : undefined) },
      { role: "user", content: mendText(fix) },
    ] : []),
  ];
}
