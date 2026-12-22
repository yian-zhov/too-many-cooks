// The notice that a key was about to go to the crowd's page. It lies over the whole window, where no piece can draw, and takes the keyboard.
// The keyboard starts on its title and not on a button: whoever is still typing a key ends with Enter, and that must not close it unread.
// The stage asks for it, and the stage is the crowd's ground: if it asks again and again, the notice no longer blocks the page.
const PATIENCE_MS = 60_000;

export function createBeware({ $, openPanel, report, onClose, now = Date.now }) {
  const box = $("beware");
  let last = -Infinity;
  box.addEventListener("close", onClose);
  $("beware-close").onclick = () => box.close();
  $("beware-key").onclick = () => { box.close(); openPanel(); };
  $("beware-report").onclick = () => { box.close(); report(); };
  return {
    show() {
      if (box.open) return;
      if (now() - last < PATIENCE_MS) box.show(); else box.showModal();
      last = now();
    },
  };
}
