import test from "node:test";
import assert from "node:assert/strict";
import { textDelta } from "../public/text-delta.js";
import { createVersion } from "../server/version.mjs";

const TEXT = `<style>.a { color: red }</style>\n${"<p>a line</p>\n".repeat(50)}`;

test("the way from one version to another is worked out once, however many views lead there", () => {
  let times = 0;
  const count = (...texts) => { times++; return textDelta(...texts); };
  const piece = (rev, html) => createVersion({ page: "home", name: "it", box: [0, 0, 9, 9], html, code: "secret", prompt: "p", jobId: `j${rev}`, run: "j1", rev, at: 0 }, count);
  const [one, two, three] = [piece(1, TEXT), piece(2, TEXT.replace("red", "tan")), piece(3, "short")];
  assert.equal(two.since(one), two.since(one));
  three.since(one); three.since(one); three.since(two);
  assert.equal(times, 3);
  assert.equal(two.since(two), `{"rev":2}`);
  assert.equal(three.since(one), three.since(undefined), "whole");
  assert.equal(times, 3);
});
