// Keeps the stage where it is. All pieces share one page, so a piece that loads it again or sends it elsewhere takes everyone off the screen.
//
// A browser tells a page before it goes, and until the next one has come, window.stop() calls that off. Right in the event is too early.
// So it is called as soon as the script that did it has ended, and once more after that, because an element can do it as well.
// The Navigation API, which is made for this, is off in a page without an origin, and the stage is one.
//
// "Play again" may mean it: if a visitor clicked on a piece or pressed a key in it and its own script does it, the shell is asked for a new
// stage, once. That script is named in the stack, as in every error. A piece can put on another name there, but all it gets is a new stage.

// `scriptAt(event)` is the script of the piece that a click or a key press is for, `scriptIn(error)` the one in its stack. Both may be undefined.
export function createStay({ win, say, scriptAt, scriptIn }) {
  const stop = win.stop.bind(win), soon = win.queueMicrotask.bind(win), later = win.setTimeout.bind(win), { userActivation } = win.navigator;
  let input = null; // The last one that nobody has used: { script, now }, and `now` while it is being handled.

  for (const type of ["pointerup", "click", "keydown"]) win.addEventListener(type, (e) => {
    if (!e.isTrusted) return;
    const it = input = { script: scriptAt(e), now: true };
    later(() => { it.now = false; }, 0);
  }, true);

  function isAsked() {
    if (!input || !userActivation.isActive) return false;
    const { script, now } = input, leaving = scriptIn(new Error());
    // A key may be for no piece, and a link that is clicked has no script.
    const asked = leaving ? leaving === script || (now && !script) : now;
    if (asked) input = null;
    return asked;
  }
  win.addEventListener("beforeunload", () => {
    soon(stop); // Before anything the crowd's code can break.
    later(stop, 0);
    if (isAsked()) say({ again: true });
  }, true);
}
