import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { createWords } from "../public/i18n.js";
import { tell } from "../public/timeline.js";
import { FAILURES, STAGES } from "../server/kitchen.mjs";
import { pickLanguage, renderPage, TABLES, wordsFor } from "../server/language.mjs";

const LANGUAGES = "en zh-Hans zh-Hant ja ko es pt-BR fr de it nl pl ru uk tr ar fa he hi bn id vi th ms".split(" ");
const holes = (text) => (text.match(/\{\w+\}/g) ?? []).sort();
const template = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const words = (lang) => createWords({ lang, words: TABLES[lang] });

test("every promised language is there, with the same keys and the same blanks", () => {
  assert.deepEqual(Object.keys(TABLES).sort(), [...LANGUAGES].sort());
  for (const lang of LANGUAGES) {
    assert.deepEqual(Object.keys(TABLES[lang]).sort(), Object.keys(TABLES.en).sort(), lang);
    for (const [key, entry] of Object.entries(TABLES[lang])) {
      assert.equal(typeof entry, typeof TABLES.en[key], `${lang} ${key}`);
      for (const text of typeof entry === "string" ? [entry] : Object.values(entry)) {
        assert.ok(text.trim(), `${lang} ${key}`);
        assert.deepEqual(holes(text), holes(typeof entry === "string" ? TABLES.en[key] : TABLES.en[key].other), `${lang} ${key}`);
      }
    }
  }
});

test("every plural form a language needs is written, and no other", () => {
  for (const lang of LANGUAGES) {
    const needed = new Intl.PluralRules(lang).resolvedOptions().pluralCategories;
    for (const [key, entry] of Object.entries(TABLES[lang])) if (typeof entry !== "string") assert.deepEqual(Object.keys(entry).sort(), [...needed].sort(), `${lang} ${key}`);
  }
  const people = (lang, ...ns) => ns.map((n) => words(lang).t("people", { n }).replace(/[\d\s\u00a0]/g, ""));
  assert.deepEqual(people("ru", 1, 2, 5, 11, 21, 22), ["человек", "человека", "человек", "человек", "человек", "человека"]);
  assert.deepEqual(people("pl", 1, 2, 5, 12, 22), ["osoba", "osoby", "osób", "osób", "osoby"]);
  assert.equal(new Set([0, 1, 2, 3, 11, 100].map((n) => TABLES.ar.people[new Intl.PluralRules("ar").select(n)])).size, 5); // 0 and 100 read alike.
  assert.equal(words("en").t("people", { n: 1200 }), "1,200 people");
});

test("the viewer's order of preference decides", () => {
  const cases = {
    "zh-TW,zh;q=0.9,en;q=0.8": "zh-Hant", "zh-HK": "zh-Hant", "zh-MO": "zh-Hant", "zh-Hant-CN": "zh-Hant",
    "zh-CN": "zh-Hans", zh: "zh-Hans", "zh-SG": "zh-Hans", "zh-Hans-HK": "zh-Hans",
    "pt-PT,pt;q=0.9": "pt-BR", "pt-BR": "pt-BR", "es-MX,es;q=0.9,en;q=0.8": "es", "en-GB": "en", "iw-IL": "he", "in-ID": "id",
    "en;q=0.2, fr;q=0.9": "fr", "de;q=0, ja;q=0.1": "ja", "is,cy;q=0.9,uk;q=0.8,en;q=0.7": "uk", "EN-us": "en", "TH": "th",
    "is": "en", "*": "en", "": "en", ";;q=,,": "en", "constructor, ko;q=0.5": "ko",
  };
  for (const [header, lang] of Object.entries(cases)) assert.equal(pickLanguage(header), lang, header);
  assert.equal(pickLanguage(undefined), "en");
});

test("every code the server can send has words, and every kind of change its own", () => {
  const duel = { votes: { a: 2, b: 1 }, won: "a" };
  const kinds = [{ t: "put", fresh: true }, { t: "put" }, { t: "remove" }, { t: "remove", why: "sunk" }, { t: "remove", why: "quarantine" }, { t: "put", why: "quarantine" }, { t: "put", back: true }, { t: "wipe" }, { t: "wipe", duel }, { t: "held", duel }, { t: "put", down: true }, { t: "takedown" }, { t: "allow" }, { t: "move", n: 1 }, { t: "move", name: "*", n: 3 }, { t: "move", n: 1, undo: 4 }];
  for (const lang of LANGUAGES) {
    for (const code of [...STAGES.map((s) => `stage-${s}`), ...FAILURES.map((f) => `why-${f}`)]) assert.ok(TABLES[lang][code], `${lang} ${code}`);
    const said = kinds.map((k) => tell({ rev: 1, name: "cat", ...k }, words(lang).t));
    assert.equal(new Set(said).size, kinds.length, `${lang}\n${said.join("\n")}`);
    assert.ok(said.every((s) => !/undefined|\{/.test(s)), said.join("\n"));
  }
});

test("a crowd's piece name cannot reorder or break the sentence around it", () => {
  assert.equal(words("ar").t("change-added", { name: "$&" }), "جديد: \u2068$&\u2069");
});

test("the first page is already in the viewer's language", () => {
  const page = renderPage(template, wordsFor("ar-EG,ar;q=0.9"));
  assert.match(page, /<html lang="ar" dir="rtl">/);
  for (const key of ["title", "hello", "replay", "feed", "feed-note"]) assert.ok(page.includes(`>${TABLES.ar[key]}<`), key);
  assert.ok(page.includes(`placeholder="${TABLES.ar.ask}"`) && page.includes(`aria-label="${TABLES.ar.send}"`));
  assert.equal(/__WORDS__|undefined/.test(page), false);
  const [, inline] = page.match(/<script id="words" type="application\/json">(.*?)<\/script>/s);
  assert.deepEqual(JSON.parse(inline), wordsFor("ar"));
  assert.equal(page.includes(TABLES.en.hello), false);
  assert.match(renderPage(template, wordsFor("ja")), /<html lang="ja" dir="ltr">/);
});

test("no words are left outside the tables", async () => {
  assert.equal(template.replace(/<!--.*?-->|<[^>]+>|__\w+__/gs, "").trim(), "");
  assert.equal(/[" ](aria-label|placeholder|title)=/.test(template), false);
  for (const file of ["shell.js", "replay.js", "feed.js", "spots.js", "timeline.js", "fx.js", "keys.js", "panel.js", "view.js", "votes.js", "steady.js", "taken.js", "notes.js", "online.js", "works.js", "share.js", "again.js", "broke.js", "stage-smash.js", "stickers.js", "sticker-order.js", "sticker-film.js", "sticker-sheets.js", "translate.js", "down.js", "entered.js", "offers.js", "report.js"])
    assert.equal(/[\u4e00-\u9fff]/.test(await readFile(new URL(`../public/${file}`, import.meta.url), "utf8")), false, file);
});

test("every language has exactly the words that are used", async () => {
  const files = (await readdir(new URL("../public/", import.meta.url))).filter((name) => /\.(js|html)$/.test(name));
  const code = (await Promise.all([...files.map((name) => `../public/${name}`), "../server/language.mjs"].map((name) => readFile(new URL(name, import.meta.url), "utf8")))).join("\n");
  const made = /^(stage|why|model|key)-|^sticker-(unreadable|too-big|not-allowed|still)$/; // Put together from a code.
  for (const key of Object.keys(TABLES.en)) assert.ok(made.test(key) || code.includes(`"${key}"`), `nobody says ${key}`);
});
