// The interface's words. The server picked the language and put its table in the page; nothing is chosen here.
// The crowd's prompts and piece names are never translated.
export function createWords(first) {
  let lang, words, numbers, plurals;
  function use(next) {
    ({ lang, words } = next);
    numbers = new Intl.NumberFormat(lang);
    plurals = new Intl.PluralRules(lang);
  }
  use(first);

  // t("people", { n: 3 }) fills the blanks, and n picks the plural form.
  // A filled-in name is isolated, so its direction cannot reorder the words around it.
  function t(key, values = {}) {
    const entry = words[key];
    const text = typeof entry === "string" ? entry : entry[plurals.select(values.n)] ?? entry.other;
    return text.replace(/\{(\w+)\}/g, (_, name) => (typeof values[name] === "number" ? numbers.format(values[name]) : `\u2068${values[name]}\u2069`));
  }
  return { t, use, number: (n) => numbers.format(n),
    dollars: (n) => new Intl.NumberFormat(lang, { style: "currency", currency: "USD", maximumSignificantDigits: 2 }).format(n),
    seconds: (n) => new Intl.NumberFormat(lang, { style: "unit", unit: "second", unitDisplay: "narrow" }).format(n), get lang() { return lang; } };
}

// Puts new words into the open page. The server fills the same attributes when it first sends the page.
export function translatePage(document, { lang, dir }, t) {
  Object.assign(document.documentElement, { lang, dir });
  for (const el of document.querySelectorAll("[data-t]")) el.textContent = t(el.dataset.t);
  for (const el of document.querySelectorAll("[data-t-label]")) el.setAttribute("aria-label", t(el.dataset.tLabel));
  for (const el of document.querySelectorAll("[data-t-hint]")) el.placeholder = t(el.dataset.tHint);
}
