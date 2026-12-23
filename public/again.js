// My change that has just gone live: what a trial of it showed, what it cost, and one click for "that did not help".
// `ask(id, prompt)` sends the same request once more, with thought. It resolves to "ok" or a word for what went wrong.
// `onDraw` is called after every change to what is shown.
const TOLD = { failed: "tried-failed", none: "tried-none", unclear: "tried-unclear" }; // What held needs no word.
const make = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });

export function createAgain({ $, words, ask, onDraw }) {
  let note = null; // { id, prompt, usd, tried, word }
  const seen = new Set();

  function draw() {
    $("again").hidden = !note;
    if (!note) return;
    const prompt = make("q", note.prompt), button = make("button", words.t("not-fixed"));
    prompt.dir = "auto";
    button.type = "button";
    button.onclick = () => send(note, button);
    const cost = typeof note.usd === "number" ? words.t("cost", { usd: words.dollars(note.usd) }) : "";
    const { result, saw } = note.tried ?? {}, small = make("small", note.word ? words.t(note.word) : cost);
    // What was seen comes from the crowd's code and from a model, so it is only ever text.
    const seenThere = TOLD[result] ? [Object.assign(make("em", words.t(TOLD[result], { saw })), { dir: "auto" })] : [];
    $("again").replaceChildren(prompt, ...seenThere, small, button);
  }
  function show(next) { note = next; draw(); onDraw(); }

  async function send(asked, button) {
    button.disabled = true;
    const word = await ask(asked.id, asked.prompt);
    if (note === asked) show(word === "ok" ? null : { ...asked, word });
  }

  return {
    // `mine` are my prompts as the server tells them. It forgets a finished one after a few seconds; the note stays.
    update(mine) {
      const fresh = mine.filter((j) => j.again && j.stage === "live" && !seen.has(j.id));
      if (!fresh.length) return;
      for (const j of fresh) seen.add(j.id);
      show(fresh.at(-1));
    },
    clear: () => show(null),
    forget({ went }) { if (went.has(note?.id)) show(null); },
    retell: draw,
  };
}
