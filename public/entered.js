// The keyboard has gone into the crowd's page. That page is on another origin and says nothing about its focus, so the ring around it
// comes from here: the last key was Tab, it was not let go in this window, and then the frame had the focus.
export function createEntered({ page, document, frame, show }) {
  let tabbed = false;
  page.addEventListener("keydown", ({ key }) => { tabbed = key === "Tab"; });
  page.addEventListener("keyup", () => { tabbed = false; });
  page.addEventListener("blur", () => {
    const byKey = tabbed;
    tabbed = false;
    // Only after this event is it known where the focus went.
    setTimeout(() => { if (byKey && document.activeElement === frame()) show(true); }, 0);
  });
  page.addEventListener("focus", () => show(false));
  return { clear: () => show(false) };
}
