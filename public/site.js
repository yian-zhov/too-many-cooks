// The page the visitor is on, as the server tells it: one stream for each page. While the next page is on its way,
// `shown` is still the last one, with its own data. Every connection starts with everything there is on the page, so after one that was
// cut off nothing of it is needed: what the server says now holds.
import { createIncoming } from "./incoming.js";
import { applyFrame, difference } from "./shared-hub.js";
import { createStream } from "./stream.js";

// `version` is that of this page's scripts, and `onNewer()` is told when the server has another one.
export function createSite({ version, onNewer, open, onState, onMine, onShared, onReactions, onStickers, onCut }) {
  let page = null, newest = 0; // the last change that was told
  let shown = { page: null, pieces: [], rooms: new Map(), state: { duels: [], previews: [], pages: [] } };

  const stream = createStream({ open: connect, onCut });

  function connect() {
    const name = page, source = open(name);
    let rooms = new Map(), arrived = false;
    const read = createIncoming();
    // The first message. What follows from another version may be nothing this page can read, so it does not listen on.
    source.addEventListener("version", ({ data }) => {
      if (data === version) return;
      stream.stop();
      onNewer();
    });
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
      const all = read(JSON.parse(data)), news = all.news?.filter(({ rev }) => rev > newest); // A new connection repeats the last ones.
      const state = news ? { ...all, news } : all;
      newest = news?.at(-1)?.rev ?? newest;
      const first = !arrived, again = first && shown.page === name ? difference(shown.rooms, rooms) : null;
      shown = { page: name, pieces: state.pieces, rooms, state };
      arrived = true;
      stream.works();
      if (again) onShared(again); // As always, the data comes before the page.
      onState(state, first);
    };
    return source;
  }
  function visit(name) {
    page = name;
    stream.start();
  }

  return { visit, get page() { return page; }, get shown() { return shown; } };
}
