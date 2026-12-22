// The model's answer about a move: one line of JSON with the new box of every piece that shall lie elsewhere or have another size.
import { mendable, NO_CHANGE } from "./edits.mjs";
import { thingsIn } from "./pages.mjs";
import { createObjectScanner, declined, isPreface, readBox } from "./patch.mjs";

const MOST = 8000, TAIL = 90;

// The pieces of a page that can be moved. Its backdrop, effects and theme always fill it.
export const movableOn = (pieces, page) => thingsIn(Object.values(pieces).filter((p) => p.page === page));

function boxesIn(text) {
  const open = text.indexOf("{");
  if (open < 0 || !isPreface(text.slice(0, open))) throw declined();
  const end = createObjectScanner()(text.slice(open));
  if (end < 0) throw mendable("The line of JSON is not finished.");
  let raw;
  try {
    raw = JSON.parse(text.slice(open, open + end)).boxes;
  } catch {
    throw mendable("The line is not JSON.");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw mendable(`The answer has no "boxes": {"name":[x,y,width,height]}.`);
  return Object.entries(raw);
}

// The same interface as createAnswerReader in patch.mjs. `pieces` are those the model was shown.
export function createBoxReader({ plan, pieces }) {
  const there = new Map(movableOn(pieces, plan.page).map((p) => [p.name, p.box]));
  let raw = "";
  return {
    push(chunk) {
      raw += chunk;
      if (raw.length > MOST) throw new Error("no plan");
    },
    box: plan.box, html: "",
    get tail() { return raw.slice(-TAIL); },
    get raw() { return raw; },
    edited: true, // So the answer itself is what "Think again" is told of.
    // What landed is worked out from `seen`, where the model saw them, and from where they are by then; see land() in world.mjs.
    finish() {
      const boxes = boxesIn(raw).map(([name, box]) => {
        if (!there.has(name)) throw mendable(`There is no piece ${JSON.stringify(name.slice(0, 40))} that can be moved. There are: ${[...there.keys()].join(", ")}.`);
        const read = readBox(box, null);
        if (!read) throw mendable(`The box of ${name} is not four numbers.`);
        return [name, read];
      }).filter(([name, box]) => box.some((n, i) => n !== there.get(name)[i]));
      if (!boxes.length) throw mendable("All pieces would stay where they are. Move at least one.", NO_CHANGE);
      return {
        action: "move", page: plan.page, target: plan.target, box: boxes.length === 1 ? boxes[0][1] : plan.box,
        boxes: Object.fromEntries(boxes), seen: Object.fromEntries(boxes.map(([name]) => [name, there.get(name)])),
      };
    },
  };
}
