// The pages the eval starts from. The game is the one a player really got, version by version, on 2026-12-21.
import { readFileSync } from "node:fs";
import { HOME } from "../public/place.js";
import { MAX_PIECES } from "../server/world.mjs";
import { PAGE } from "./eval-cases.mjs";

export const ME = "visitor", SOMEONE = "someone";

// The player's four versions, each with the request it answered. In the first about 7 of 100 mushrooms walk, then hardly any, then none.
export const MARIO = readFileSync(new URL("./fixtures/mario.jsonl", import.meta.url), "utf8").trim().split("\n").map((line) => ({ name: "mario", author: ME, ...JSON.parse(line) }));

// Version 3 with its mushrooms put on top of the ground, where they can walk. Made by hand, for what must not be broken.
export const STUCK = "if (c === 'g' && y > 0) enemies.push({x: x*TS, y: y*TS+2, vx: -0.5, dead: 0});";
export const FREE = "if (c === 'g' && y === 11 && x % 9 === 5) enemies.push({x: x*TS, y: y*TS-12, vx: -0.5, dead: 0});";
export const GOOD_MARIO = { ...MARIO[2], html: MARIO[2].html.replace(STUCK, () => FREE) };

const others = Object.values(PAGE).map((p) => ({ name: p.name, box: p.box, html: p.html, author: SOMEONE, prompt: `add the ${p.name}` }));

const MEMOS = ["交电费", "给妈妈打电话", "买牛奶", "周五看电影", "还书", "浇花", "约牙医", "学做红烧肉", "跑步五公里", "写周报", "修自行车", "订机票"];
const memo = (i) => ({
  name: `memo-${i}`, box: [(i * 13) % 80, (i * 29) % 80, 18, 14], author: SOMEONE, prompt: `贴一张便签:${MEMOS[i % MEMOS.length]}${i < MEMOS.length ? "" : `(${i})`}`,
  html: `<style>p{margin:0;padding:1em;background:hsl(${(i * 40) % 60} 90% 75%);font:700 1.6vw system-ui}</style><p>${MEMOS[i % MEMOS.length]}</p>`,
});
export const MILK = "memo-2";
export const FULL = Array.from({ length: MAX_PIECES - 1 }, (_, i) => memo(i));
export const OTHERS = others;

// What happened so far, as the site's own log has it. The last of `puts` came last.
export const eventsOf = (puts) => puts.map(({ name, box, html, author, prompt, notes }, i) => {
  const rev = i + 1, at = Date.now() - (puts.length - i) * 60_000;
  return { t: "put", rev, at, piece: { page: HOME, name, box, html, code: "", notes, author, prompt, jobId: `start-${rev}`, rev, at } };
});
