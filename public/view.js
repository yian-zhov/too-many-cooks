// Beside the open list the page is shown smaller, never narrower: the stage keeps the size of the window,
// so nothing the crowd has drawn is stretched. The style sheet applies the numbers, on desktops only.
export const LIST = 318; // The list and the space around it, in pixels.
export const EDGE = 14; // The space on the other side of the page.

export const fitOf = (width) => (width - LIST - EDGE) / width;

export function fitView(root) {
  const measure = () => root.style.setProperty("--fit", fitOf(innerWidth));
  root.style.setProperty("--list", `${LIST}px`);
  root.style.setProperty("--gap", `${EDGE}px`);
  addEventListener("resize", measure);
  measure();
}
