// The server may come back as a newer version than the scripts of this page. The page then loads itself again, and what was being typed
// goes along. See server/build.mjs for the version. Nothing here counts the loads: the server lets no cache keep the page, so the one
// that comes has the version of the server it comes from.
const TEXTS = ["prompt", "sticker-ask", "place-name"]; // Never the field for the key.
const DIALOGS = ["panel", "report", "works", "beware"];
const KEPT = "typed";

export function createUpgrade({ $, storage, reload }) {
  let due = false, composing = false, working = 0;

  // Runs as the page goes: until the new one arrives, people go on typing.
  function keep() {
    const focus = TEXTS.find((id) => $(id) === document.activeElement);
    const cursor = focus && [focus, $(focus).selectionStart, $(focus).selectionEnd];
    storage.setItem(KEPT, JSON.stringify({ texts: TEXTS.map((id) => [id, $(id).value]), cursor }));
  }
  function restore() {
    const kept = storage.getItem(KEPT);
    if (kept === null) return;
    storage.removeItem(KEPT);
    const { texts, cursor } = JSON.parse(kept);
    for (const [id, text] of texts) $(id).value = text;
    if (!cursor) return;
    const [id, from, to] = cursor;
    $(id).focus();
    $(id).setSelectionRange(from, to);
  }

  function look() {
    if (!due || composing || working || DIALOGS.some((id) => $(id).open)) return;
    due = false;
    addEventListener("pagehide", keep);
    reload();
  }
  document.addEventListener("compositionstart", () => { composing = true; });
  document.addEventListener("compositionend", () => { composing = false; look(); });
  for (const id of DIALOGS) $(id).addEventListener("close", look);

  return {
    restore,
    // There is a newer version. Loads the page as soon as nobody is in the middle of something.
    start() { due = true; look(); },
    // Waits for `work`, a promise, before it loads the page.
    async during(work) {
      working++;
      try { return await work; } finally { working--; look(); }
    },
  };
}
