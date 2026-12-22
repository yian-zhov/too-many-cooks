// The model's answer about one piece: a line of JSON, then either the whole new HTML or edits to the code that is there.
// Server code is cut out right here, so nothing that reads an answer can pass it on by mistake.
import { afterEdits, applyEdits, beforeMarker, countOf, hasMarker, isUnfinished, mendable, NO_CHANGE, OPEN, readEdits, sourceOf } from "./edits.mjs";
import { THEME } from "../public/place.js";
import { mergeNotes } from "./notes.mjs";
import { takeServerCode, visibleSoFar } from "./sandbox/extract.mjs";
import { tokensOf } from "./tokens.mjs";

const MAX_HEAD = 4000;
export const MAX_HTML = 40_000; // characters, server code included
export const MAX_PIECE_TOKENS = 16_000; // so that a piece always fits whole into the next request about it
const TAIL = 90;

const AS_TEXT = "If people are to read such a line in the piece itself, write &lt; and &gt; in it.";
const MIXED = `The answer has marker lines of edits (${OPEN}) in or behind other code, where they are not read as edits. Write one or the other: only edits, the first one right after the line of JSON, or only the complete code with the change already made in it and no marker lines. ${AS_TEXT}`;
const SAME = "It is the same as before, letter for letter and in the same place, so nothing was changed. Do what the request asks for.";

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

// A box from the model, or `otherwise` if it is none.
export function readBox(raw, otherwise) {
  if (!Array.isArray(raw) || raw.length !== 4 || !raw.every(Number.isFinite)) return otherwise;
  const [x, y, w, h] = raw;
  return [clamp(x, 0, 95), clamp(y, 0, 95), clamp(w, 5, 100), clamp(h, 5, 100)];
}

// The model answered with something other than JSON, most often a refusal in prose.
export const declined = () => Object.assign(new Error("no plan"), { kind: "declined" });
// What may stand before the JSON: nothing but a fence.
export const isPreface = (text) => /^\s*(`{0,3}|```\w*\s*)$/.test(text) && text.length <= 1000;

// Finds the end of the first JSON object, looking at each character once however the text is cut.
export function createObjectScanner() {
  let depth = 0, inString = false, escaped = false;
  // Returns how many characters of the chunk belong to the object once it closes, or -1.
  return (chunk) => {
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (escaped) escaped = false;
      else if (inString) {
        if (c === "\\") escaped = true;
        else if (c === '"') inString = false;
      } else if (c === '"') inString = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) return i + 1;
    }
    return -1;
  };
}

// What viewers may see of edits: those that are finished and lie in the browser's part of the code.
function previewOf({ html }, edits) {
  let last = "";
  const shown = edits.reduce((text, { search, replace }) => {
    if (!search.trim() || hasMarker(replace) || countOf(text, search) !== 1) return text;
    last = replace;
    return text.replace(search, () => replace);
  }, html);
  const seen = shown === html ? "" : visibleSoFar(shown);
  return { html: seen, tail: seen.includes(last) ? last.slice(-TAIL) : "" };
}

// Reads in order: an optional fence, the JSON, optional fences, the code. A fence that opened ends the HTML when it closes.
// `plan` says which piece this is about, `old` is that piece as the model was shown it, or null.
// `kept` is the change of the last answer if only its check was no good: a new check alone then leaves its code as it is.
export function createAnswerReader({ plan, old = null, kept = null }) {
  const scan = createObjectScanner();
  let step = "start"; // start -> head -> gap -> html or edits -> done
  let text = "", raw = "", head = null, fenced = false;
  let behind = ""; // What follows the fence that ended the code.
  let shown = { html: "", tail: "" }, finished = 0;

  const steps = {
    start() {
      const open = text.indexOf("{");
      if (!isPreface(open < 0 ? text : text.slice(0, open))) throw declined();
      if (open < 0) return;
      fenced = text.slice(0, open).includes("```");
      const rest = text.slice(open);
      text = "";
      step = "head";
      steps.head(rest);
    },
    head(chunk) {
      const end = scan(chunk);
      text += end < 0 ? chunk : chunk.slice(0, end);
      if (text.length > MAX_HEAD) throw new Error("no plan");
      if (end < 0) return;
      const { box, notes } = JSON.parse(text);
      head = { box: plan.target === THEME ? plan.box : readBox(box, plan.box), notes: mergeNotes(notes, old?.notes) };
      text = chunk.slice(end);
      step = "gap";
      steps.gap();
    },
    gap() {
      text = text.trimStart();
      if (/^(`{0,3}|```\w*[ \t]*\r?)$/.test(text) || OPEN.startsWith(text)) return; // Might still become a fence, or an edit.
      const fence = /^```(\w*)[ \t]*\r?\n/.exec(text);
      if (fence) {
        fenced = !(fenced && !fence[1]); // A bare fence closes the one around the JSON; any other opens.
        text = text.slice(fence[0].length);
        return steps.gap();
      }
      step = text.startsWith(OPEN) ? "edits" : "html";
      steps[step](0);
    },
    html(from) {
      const close = fenced ? text.indexOf("```", from) : -1;
      if (close >= 0) {
        behind = text.slice(close);
        text = text.slice(0, close);
        step = "done";
      }
      if (text.length > MAX_HTML) throw new Error("too much code");
      const html = visibleSoFar(beforeMarker(text));
      shown = { html, tail: html.slice(-TAIL) };
    },
    edits() {
      if (text.length > MAX_HTML) throw new Error("too much code");
      const edits = readEdits(text);
      if (!old || edits.length === finished) return;
      finished = edits.length;
      shown = previewOf(old, edits);
    },
  };

  // The whole new code of the piece, server code and all.
  function result() {
    if (step === "gap" && text.startsWith("<<")) throw mendable("The answer is not finished.");
    if (step === "gap") return "";
    if (step !== "edits" && !hasMarker(`${text}\n${behind}`)) return text.trim();
    if (!old) throw mendable(`There is no code yet that could be edited. Write the complete code, without marker lines of edits. ${AS_TEXT}`);
    if (step !== "edits") throw mendable(MIXED);
    if (isUnfinished(text)) throw mendable(`The answer is not finished: every edit needs its three marker lines, each on a line of its own.`);
    return applyEdits(sourceOf(old), readEdits(text)).trim();
  }

  return {
    push(chunk) {
      raw += chunk;
      if (step === "done") {
        behind += chunk;
        return;
      }
      if (step === "head") return steps.head(chunk);
      const from = Math.max(0, text.length - 2); // A closing fence may be cut in two.
      text += chunk;
      if (step === "edits" && !chunk.includes("E")) return; // No edit ends without the last letter of REPLACE.
      steps[step](from);
    },
    get box() { return head?.box ?? plan.box; },
    get begun() { return Boolean(head); },
    get html() { return shown.html; },
    get tail() { return shown.tail; },
    get raw() { return raw; }, // Not for viewers: it may hold server code.
    get edited() { return step === "edits"; },
    finish() {
      if (step === "start") throw declined();
      if (!head) throw new Error("no plan");
      const { html: page, code, check: within } = takeServerCode(result()), html = page.trim();
      const check = within || (step === "edits" ? takeServerCode(afterEdits(text)).check : "");
      const whole = sourceOf({ html, code }).trim();
      if (!whole && check && kept) return { ...kept, notes: head.notes, check };
      if (!whole) throw new Error("no code");
      if (whole.length > MAX_HTML || tokensOf(whole) > MAX_PIECE_TOKENS) throw new Error("too much code");
      // A check or notes alone change nothing that anybody could see. The model was told the box of the plan.
      if (old && whole === sourceOf(old).trim() && head.box.every((n, i) => n === plan.box[i])) throw mendable(SAME, NO_CHANGE);
      return { action: "put", page: plan.page, target: plan.target, ...head, html, code, check };
    },
  };
}
