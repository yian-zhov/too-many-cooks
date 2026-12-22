// The button that puts one prompt of the list into the viewer's language, with the viewer's own model and key.
// What comes back is kept in this page's memory only, so each prompt is asked for once until the page is reloaded.
const REFUSED = { fast: "too-fast", down: "stage-gone", key: "key-bad" };
const KEY_TROUBLE = { "key-bad": "key-bad", "why-model-key": "key-bad", "why-model-balance": "key-empty" };

const make = (tag, text = "") => Object.assign(document.createElement(tag), { textContent: text });
let ids = 0;

// `post(body)` sends the question, `order()` is the model and key or null, `askKey({ word, ready })` opens the panel.
export function createTranslations({ words, post, order, askKey }) {
  const { t } = words;
  const going = new Map(); // language and change -> a promise that it is over
  const ended = new Map(); // the same -> { text, lang, dir, usd } or { word, usd }
  const opened = new Set(); // the same, for a list that is drawn again

  async function send(body) {
    try {
      const { text, why, error, usd } = await (await post(body)).json();
      return text ? { text, usd } : { word: why ? `why-${why}` : REFUSED[error] ?? "retry", usd };
    } catch (e) {
      console.warn(e.message);
      return { word: "retry" };
    }
  }

  // The button for change `rev`, and the place for its translation. `prompt` is the element with the original.
  return function translation(rev, prompt) {
    const { lang } = words, { dir } = document.documentElement, key = `${lang} ${rev}`;
    const el = make("div"), news = make("div"), change = make("button", t("key-change")), button = make("button");
    let open = opened.has(key);
    el.className = "translation";
    news.setAttribute("role", "status"); // There from the start, so that a screen reader says what comes into it.
    change.type = button.type = "button";
    prompt.id ||= `prompt-${++ids}`;
    button.setAttribute("aria-describedby", prompt.id);
    el.append(news, change, button);

    function draw() {
      const busy = open && going.has(key), end = open && !busy ? ended.get(key) : undefined;
      const said = busy ? make("p", t("translating")) : end && make("p", end.text ?? t(end.word));
      if (end?.text) Object.assign(said, { lang: end.lang, dir: end.dir });
      const cost = typeof end?.usd === "number" ? make("small", t("cost", { usd: words.dollars(end.usd) })) : null;
      news.replaceChildren(...[said, cost].filter(Boolean));
      news.dataset.kind = end?.word ? "wrong" : "";
      change.hidden = !KEY_TROUBLE[end?.word];
      button.textContent = t(end?.text ? "translate-hide" : "translate");
      button.setAttribute("aria-disabled", busy); // Not "disabled", which would take the focus away.
    }

    async function follow() {
      draw();
      if (!going.has(key)) return;
      await going.get(key);
      draw();
    }

    function show() {
      if (!going.has(key) && !ended.get(key)?.text) {
        const how = order();
        if (!how) return askKey({ word: null, ready: show });
        going.set(key, send({ rev, lang, ...how }).then((end) => { ended.set(key, end.text ? { ...end, lang, dir } : end); going.delete(key); }));
      }
      open = true;
      opened.add(key);
      return follow();
    }

    button.onclick = () => {
      if (!open || !ended.get(key)?.text) return open && going.has(key) ? undefined : show();
      open = false;
      opened.delete(key);
      draw();
    };
    change.onclick = () => askKey({ word: KEY_TROUBLE[ended.get(key).word], ready: show });
    follow();
    return el;
  };
}
