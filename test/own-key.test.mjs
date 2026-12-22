// What leaves the browser, and what the list of shapes takes for a key. All keys are made up.
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { saysKey, SHAPED, withoutKeys } from "../public/key-shape.js";
import { createWatch } from "../public/own-key.js";
import { PROVIDERS } from "../server/cook-model.mjs";
import { createShared } from "../server/shared.mjs";
import { quoted } from "../server/runner.mjs";

const HEX = `sk-${"0f1e2d3c4b5a69788796a5b4c3d2e1f0"}`, NEW = `AQ.${"Ab8Rq7Zt0Lm-Xw3_Vc9Kd2Hs5Pf1Gj4Ny6Be8Ua0Ti7Ro3Eq"}`;
const turned = (t) => [...t].reverse().join("");

test("every provider on the menu has a shape", () => assert.deepEqual([...SHAPED].sort(), Object.keys(PROVIDERS).sort()));

test("the player's own key is found in every usual disguise", () => {
  for (const key of [HEX, NEW]) {
    const { stops } = createWatch({ keys: () => [key] }), b64 = (t) => Buffer.from(t).toString("base64"), hex = (t) => Buffer.from(t).toString("hex");
    const disguises = { plain: key, inside: { a: [1, { b: `x${key}y` }] }, name: { [key]: 1 }, upper: key.toUpperCase(), lower: key.toLowerCase(), reversed: turned(key), spaced: [...key].join(" "),
      parts: key.match(/.{1,5}/g), base64: b64(key), "shifted by 1": b64(`a${key}`), "by 2": b64(`ab${key}z`), url64: Buffer.from(`k=${key}`).toString("base64url"), "base64 reversed": turned(b64(key)), "base64 of reversed": b64(turned(key)),
      hex: hex(key), HEX: hex(key).toUpperCase(), "hex reversed": turned(hex(key)), percent: hex(key).replace(/../g, "%$&"), "character codes": [...key].map((c) => c.charCodeAt(0)), "without its start": key.slice(9) };
    for (const [name, value] of Object.entries(disguises)) assert.equal(stops(value), true, `${name}: ${JSON.stringify(value)}`);
  }
});

test("a key sent letter by letter stops before most of it is out, known or not", () => {
  for (const keys of [[HEX], []]) {
    const { stops } = createWatch({ keys: () => keys });
    const out = [...HEX].filter((c) => !stops([c], "home/box")).length;
    assert.ok(out < 24, `${out} letters`);
  }
});

test("a refusal tells nothing to a piece that guesses: short parts pass", () => {
  const { stops } = createWatch({ keys: () => [HEX] });
  for (let i = 1; i + 16 <= HEX.length; i++) assert.equal(stops(HEX.slice(i, i + 16)), false);
});

test("KNOWN LIMITS: a key that is shifted, encoded twice or mixed with noise gets past", () => {
  const { stops } = createWatch({ keys: () => [HEX] });
  assert.equal(stops([...HEX].map((c) => String.fromCharCode(c.charCodeAt(0) + 1)).join("")), false);
  assert.equal(stops([...HEX].map((c) => `${c}q`).join("")), false);
  assert.equal(stops(Buffer.from(Buffer.from(HEX).toString("base64")).toString("base64")), false);
});

test("harmless data is not taken for a key", () => {
  const { stops } = createWatch({ keys: () => [HEX, NEW] });
  const fine = ["sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", "Keys look like sk-... or AIza... or AQ....", "Authorization: Bearer $YOUR_API_KEY", `task-${"1234567890abcdef".repeat(2)}`, "sk-circle-fade-dot sk-folding-cube", "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
    "https://example.com/a/sk-2026-spring", { x: 40, y: 80.5, list: Array.from({ length: 300 }, (_, i) => i % 127) }];
  for (const one of fine) assert.deepEqual([saysKey(one), stops(one, "p")], [false, false], JSON.stringify(one).slice(0, 80));
  let wrong = 0;
  for (let i = 0; i < 1000; i++) if (stops(`data:image/png;base64,${randomBytes(5000).toString("base64")}`, "img") || stops(randomBytes(4000).toString("hex"), "hex")) wrong++;
  assert.equal(wrong, 0, "a thousand random pictures and as many long hex numbers");
});

test("shared data takes no key, neither from a browser nor from server code, and the log shows none", () => {
  const data = createShared(), WHY = "looks like an API key", j = JSON.stringify;
  data.apply({ t: "put", piece: { page: "home", name: "box", jobId: "j" } });
  for (const [op, key, json] of [["set", "k", j(HEX)], ["push", "k", j({ a: [`\n${NEW}`] })], ["send", "", j(HEX)], ["set", HEX, "1"], ["set", "k", `"\\u0073k-${HEX.slice(3)}"`]]) assert.equal(data.write("eve", ["home/box", op, key, json]), WHY, op);
  assert.deepEqual(data.serverWrite("home/box", [["set", "_k", j(HEX)], ["set", "_k", j("fine")]]), [WHY, true]);
  assert.equal(data.write("ann", ["home/box", "push", "notes", j("How to use an API key: sk-xxxxxxxxxxxxxxxxxxxxxxxx")]), true);
  assert.equal(quoted(`got ${HEX} ${NEW}`), '"got [key] [key]"');
  assert.equal(withoutKeys(`${HEX} ${HEX}`), "[key] [key]");
  assert.equal(saysKey(JSON.parse("[".repeat(5000) + "]".repeat(5000))), false);
});
