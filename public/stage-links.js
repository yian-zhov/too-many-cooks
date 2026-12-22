// Ways from one page to another, for the crowd's code. The shell decides; here a visit needs a click or a key press,
// and one of those is good for one visit, so no page can send people away before they have done anything.
export function createLinks({ win, say, pageOf }) {
  let gesture = null; // where the last unused one was, in percent of the screen

  const place = (e) => (e.clientX || e.clientY ? [(100 * e.clientX) / win.innerWidth, (100 * e.clientY) / win.innerHeight] : [50, 50]);
  for (const type of ["pointerup", "click", "keydown"]) win.addEventListener(type, (e) => { if (e.isTrusted) gesture = place(e); }, true);

  function go(page) {
    if (!gesture || !win.navigator.userActivation.isActive) return console.warn(`go("${page}") works only after a click or a key press`);
    say({ visit: String(page), at: gesture });
    gesture = null;
  }

  // Bubbling, so a piece may handle the click itself and cancel it.
  win.addEventListener("click", (e) => {
    const path = e.composedPath();
    const link = path.find((el) => el.localName === "a" && el.hasAttribute("href"));
    const asked = path.find((el) => el.dataset?.go)?.dataset.go;
    const handled = e.defaultPrevented;
    if (link) e.preventDefault(); // It would replace the stage itself.
    if (handled) return;
    const page = asked ?? (link && pageOf(link.getAttribute("href")));
    if (page) go(page);
  });

  return { go };
}
