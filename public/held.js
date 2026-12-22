// Scripts that hung this browser. It does not run them for a day, also after the page was loaded again, unless the visitor wants them back.
// They are known by their run (server/blame.mjs), so a version with another script starts afresh, and one with another color does not.
const KEY = "held", DAY_MS = 86_400_000, MOST = 100;

export function createHeld({ storage, now = Date.now }) {
  let held = new Map(read());

  function read() {
    try {
      return JSON.parse(storage.getItem(KEY) ?? "[]").filter(([run, at]) => typeof run === "string" && now() - at < DAY_MS);
    } catch { return []; } // Not written by this.
  }
  function keep(next) {
    held = new Map([...next].slice(-MOST));
    storage.setItem(KEY, JSON.stringify([...held]));
  }
  return {
    has: (run) => held.has(run),
    add(run) { keep([...held, [run, now()]]); },
    free(runs) { keep([...held].filter(([run]) => !runs.includes(run))); },
  };
}

// Says which pieces of this page are not running, with a button to try them again.
export function createHeldNote({ $, words, held, onFree, onDraw }) {
  let pieces = [], shown = "";
  function draw() {
    const names = [...new Set(pieces.map((p) => p.name))].join(", ");
    $("held").hidden = !names;
    $("held-say").textContent = names && words.t("held", { name: names });
    onDraw();
  }
  $("held-run").onclick = () => { held.free(pieces.map((p) => p.run)); onFree(); };
  return {
    // `all` is what is on the page.
    show(all) {
      pieces = all.filter((p) => held.has(p.run));
      const now = pieces.map((p) => p.run).join();
      if (now === shown) return;
      shown = now;
      draw();
    },
    retell: draw,
  };
}
