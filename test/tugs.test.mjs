import test from "node:test";
import assert from "node:assert/strict";
import { createHistory } from "../server/history.mjs";
import { createWorld } from "../server/world.mjs";
import { TUG_MS } from "../server/tugs.mjs";
import { mergeTugs } from "../public/feed-list.js";

const put = (author, html, more) => ({ action: "put", page: "home", target: "cat", box: [0, 0, 9, 9], html, author, prompt: `${author} ${html}`, jobId: `${author}-${html}`, ...more });
function setup() {
  const clock = { t: 0 }, history = createHistory();
  const world = createWorld({ now: () => clock.t, onEvent: history.add });
  const rounds = () => history.rows.map((r) => r.tug?.round ?? 0);
  return { clock, history, world, rounds };
}

test("the third move between the same two is round 2, and each says whom it is against", () => {
  const { world, history, rounds } = setup();
  world.land(put("ann", "1")); world.land(put("bob", "2")); world.land(put("ann", "3")); world.land(put("bob", "4")); world.land(put("bob", "5"));
  world.restore("ann", 3);
  world.land({ action: "remove", page: "home", target: "cat", author: "bob", prompt: "away", jobId: "r" });
  assert.deepEqual(rounds(), [0, 0, 2, 3, 3, 4, 5]);
  assert.deepEqual(history.rows[4].tug, { round: 3, from: 2, against: "ann 3" }, "a second try is no new round");
  assert.deepEqual(history.rows[5].tug, { round: 4, from: 2, against: "bob 5" });
  assert.equal(JSON.stringify(history.rows).includes("author"), false);
  assert.deepEqual(createHistory(world.events).rows, history.rows, "a restart counts the same");
});

test("a third person, ten quiet minutes, another page and a wipe all start the count anew", () => {
  const { clock, world, rounds } = setup();
  for (const who of ["ann", "bob", "ann", "cat", "ann"]) world.land(put(who, `${++clock.t}`));
  assert.deepEqual(rounds(), [0, 0, 2, 0, 2]);
  clock.t += TUG_MS;
  world.land(put("cat", "x"));
  assert.equal(rounds().at(-1), 3, "ten minutes to the dot still count");
  clock.t += TUG_MS + 1;
  world.land(put("ann", "y"));
  assert.equal(rounds().at(-1), 0);
  world.land(put("cat", "z", { page: "shop" }));
  world.land(put("cat", "z2"));
  assert.equal(rounds().at(-1), 2);
  world.quarantine("cat-z2");
  world.land(put("cat", "w"));
  assert.equal(rounds().at(-1), 0, "code that was taken down is nobody's move");
});

test("the list shows one tug as one entry, at the place of its newest change", () => {
  const { world, history } = setup();
  world.land(put("ann", "1")); world.land(put("bob", "2"));
  world.land(put("dan", "hat", { target: "hat" }));
  world.land(put("ann", "3")); world.land(put("dan", "hat2", { target: "hat" })); world.land(put("bob", "4"));
  assert.deepEqual(mergeTugs(history.rows.toReversed()).map((g) => [g.key, g.rows.map((r) => r.rev)]), [["tug:2", [6, 4, 2]], [5, [5]], [3, [3]], [1, [1]]]);
  assert.deepEqual(mergeTugs([]), []);
});
