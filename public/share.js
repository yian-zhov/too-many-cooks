// Copies the link to the change on screen, or to the whole replay.
const SAY_MS = 6000;

export function createShare({ $, t, at }) {
  let quiet = null;

  async function copy(path) {
    const link = `${location.origin}${path}`;
    clearTimeout(quiet);
    $("shared").textContent = "";
    try {
      await navigator.clipboard.writeText(link);
      $("shared").textContent = t("copied");
    } catch {
      $("shared").textContent = link; // The browser said no. It can still be copied by hand.
      return;
    }
    quiet = setTimeout(() => { $("shared").textContent = ""; }, SAY_MS);
  }

  $("share").onclick = () => copy(at() ? `/s/${at()}` : "/play");
  $("share-play").onclick = () => copy("/play");
}
