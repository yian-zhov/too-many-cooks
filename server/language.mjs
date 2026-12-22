// Picks the interface language from the browser's Accept-Language and writes the page in it, so nothing changes after load.
// To add a language, add public/i18n/<tag>.json with the same keys as en.json.
import { readdirSync, readFileSync } from "node:fs";

const DIR = new URL("../public/i18n/", import.meta.url);
export const TABLES = Object.fromEntries(readdirSync(DIR).filter((f) => f.endsWith(".json"))
  .map((f) => [f.slice(0, -5), JSON.parse(readFileSync(new URL(f, DIR), "utf8"))]));

const RTL = new Set(["ar", "fa", "he"]);
const RENAMED = { iw: "he", in: "id", pt: "pt-BR" }; // Two old codes that some phones still send, and our one Portuguese.
const TRADITIONAL = new Set(["hant", "tw", "hk", "mo"]);

function tableFor(tag) {
  const [main, ...rest] = tag.toLowerCase().split("-");
  if (main === "zh") return !rest.includes("hans") && rest.some((part) => TRADITIONAL.has(part)) ? "zh-Hant" : "zh-Hans";
  const name = Object.hasOwn(RENAMED, main) ? RENAMED[main] : main;
  return Object.hasOwn(TABLES, name) ? name : null;
}

// The first language the viewer prefers that has a table, or English.
export function pickLanguage(header = "") {
  const wanted = header.split(",").map((part) => {
    const [tag, ...params] = part.split(";").map((s) => s.trim());
    const q = params.find((p) => /^q=/i.test(p));
    return { tag, q: q ? Number(q.slice(2)) : 1 };
  });
  return wanted.filter(({ q }) => q > 0).toSorted((a, b) => b.q - a.q).map(({ tag }) => tableFor(tag)).find(Boolean) ?? "en";
}

export const wordsFor = (header) => {
  const lang = pickLanguage(header);
  return { lang, dir: RTL.has(lang) ? "rtl" : "ltr", words: TABLES[lang] };
};

export const escape = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

// data-t marks an element's text, data-t-label its aria-label, data-t-hint its placeholder.
export function renderPage(html, { lang, dir, words }) {
  return html
    .replace("<html>", `<html lang="${lang}" dir="${dir}">`)
    .replace(/ data-t-label="([\w-]+)"/g, (all, key) => `${all} aria-label="${escape(words[key])}"`)
    .replace(/ data-t-hint="([\w-]+)"/g, (all, key) => `${all} placeholder="${escape(words[key])}"`)
    .replace(/ data-t="([\w-]+)"[^>]*>/g, (all, key) => all + escape(words[key]))
    .replace("__WORDS__", () => JSON.stringify({ lang, dir, words }).replaceAll("<", "\\u003c"));
}
