// Keeps the screen on while this browser works for its player: a phone that goes dark cuts the connection to the model. The browser takes
// the lock back whenever the page is hidden, and may refuse it, for example when the battery is low. Then the screen goes dark as always.
export function createAwake({ document, wakeLock }) {
  let wanted = false, lock = null, asking = false;

  async function look() {
    if (!wakeLock || asking) return;
    if (!wanted) { lock?.release(); lock = null; return; }
    if (document.hidden || (lock && !lock.released)) return;
    asking = true;
    try { lock = await wakeLock.request("screen"); } catch (err) { console.warn(err.message); }
    asking = false;
    if (!wanted) look();
  }
  document.addEventListener("visibilitychange", look);
  return { keep(is) { wanted = is; look(); } };
}
