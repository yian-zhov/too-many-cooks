// Changes to code that is already there: "find this, put that". Each must match exactly once, so nothing is changed by accident.
export const OPEN = "<<<<<<< SEARCH";
const CLOSE = ">>>>>>> REPLACE";
const EDIT = /^<<<<<<< SEARCH[ \t]*\r?\n([^]*?)^=======[ \t]*\r?\n([^]*?)^>>>>>>> REPLACE[ \t]*\r?$/gm;
const MARK = /^(<<<<<<<|=======|>>>>>>>)/m;
// A line that is one of our markers and nothing else. A piece about conflicts or edits passes: markers that are escaped, in a string, amid
// other text or from git, which names a branch behind them, are not such a line. Nor does ======= alone count, which people draw lines with.
const MARKER_LINE = /^([ \t]*)(?:<<<<<<< SEARCH|>>>>>>> REPLACE)[ \t]*\r?$/m;

// What the model can put right when it is told of it. `why` is what the prompt fails with if it does not.
export const mendable = (message, why = "bad code") => Object.assign(new Error(message), { kind: "mendable", why });
export const NO_CHANGE = "no change";

// The code of a piece as the model sees it and as edits apply to it.
export const sourceOf = ({ html, code }) => `${html}${code ? `\n<script type="server">${code}</script>` : ""}`;

const body = (text) => text.replace(/\r?\n$/, "");

// The finished edits so far.
export const readEdits = (text) => [...text.matchAll(EDIT)].map(([, search, replace]) => ({ search: body(search), replace: body(replace) }));

// What stands behind the last finished edit.
export const afterEdits = (text) => { const last = [...text.matchAll(EDIT)].at(-1); return last ? text.slice(last.index + last[0].length) : ""; };

// Whether anything is left that began as an edit.
export const isUnfinished = (text) => MARK.test(text.replace(EDIT, ""));

// Whether edits were left in what should be code.
export const hasMarker = (text) => MARKER_LINE.test(text);

// The part of an unfinished answer in front of the first marker line, also if that line has only begun.
export function beforeMarker(text) {
  const marker = MARKER_LINE.exec(text);
  if (marker) return text.slice(0, marker.index + marker[1].length);
  const line = text.slice(text.lastIndexOf("\n") + 1).trimStart();
  return line && [OPEN, CLOSE].some((mark) => mark.startsWith(line)) ? text.slice(0, -line.length) : text;
}

export function countOf(source, search) {
  let n = 0;
  for (let at = source.indexOf(search); at >= 0; at = source.indexOf(search, at + 1)) n++;
  return n;
}

export function applyEdits(source, edits) {
  return edits.reduce((text, { search, replace }, i) => {
    const which = `Edit ${i + 1} of ${edits.length} was not applied`;
    if (!search.trim()) throw mendable(`${which}: its SEARCH part is empty.`);
    if (hasMarker(replace)) throw mendable(`${which}: there is a marker line of another edit in its new text. Every edit needs its three marker lines.`);
    const n = countOf(text, search);
    if (n === 1) return text.replace(search, () => replace);
    const quote = `It begins with: ${JSON.stringify(search.slice(0, 200))}`;
    throw mendable(n ? `${which}: its SEARCH text is there ${n} times, so add lines around it until it is there once. ${quote}` : `${which}: its SEARCH text is not in the code, letter for letter. ${quote}`);
  }, source);
}
