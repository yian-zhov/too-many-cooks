// The page the visitor is on, as the server tells it: one stream for each page. While the next page is on its way,
// `shown` is still the last one, with its own data.
import { createIncoming } from "./incoming.js";
import { applyFrame } from "./shared-hub.js";

export function createSite({ open, onState, onMine, onShared, onReactions, onStickers }) {
  let source = null, page = null;
  let shown = { page: null, pieces: [], rooms: new Map(), state: { duels: [], previews: [], pages: [] } };

  function visit(name) {
    source?.close();
    page = name;
    source = open(name);
    let rooms = new Map(), arrived = false;
    const read = createIncoming();
    source.addEventListener("shared", ({ data }) => {
      const news = JSON.parse(data);
      rooms = applyFrame(rooms, news).rooms;
      if (!arrived) return;
      shown = { ...shown, rooms };
      onShared(news);
    });
    source.addEventListener("mine", ({ data }) => onMine(JSON.parse(data)));
    source.addEventListener("react", ({ data }) => { if (arrived) onReactions(JSON.parse(data)); });
    source.addEventListener("stickers", ({ data }) => onStickers(JSON.parse(data)));
    source.onmessage = ({ data }) => {
      const state = read(JSON.parse(data));
      shown = { page: name, pieces: state.pieces, rooms, state };
      const first = !arrived;
      arrived = true;
      onState(state, first);
    };
  }

  return { visit, get page() { return page; }, get shown() { return shown; } };
}
