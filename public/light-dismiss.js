// A click outside closes a dialog with closedby="any". Safari knows that attribute only from 27.3 on, so for older ones it is done here.
export function closeOutside(dialog) {
  if ("closedBy" in dialog) return;
  // A click on the backdrop goes to the dialog itself, as one on its padding does.
  const isOutside = ({ target, clientX: x, clientY: y }) => {
    const { left, top, right, bottom } = dialog.getBoundingClientRect();
    return target === dialog && (x < left || x > right || y < top || y > bottom);
  };
  let began = false; // Text that is selected with the mouse may end outside, and that is a click on the dialog, too.
  dialog.addEventListener("pointerdown", (e) => { began = isOutside(e); });
  dialog.addEventListener("click", (e) => { if (began && isOutside(e)) dialog.close(); });
}
