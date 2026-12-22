// Libraries in the stage: loaded when a piece first asks, one copy for all pieces.
const moduleFrom = async (text, more = []) => {
  const url = URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
  try { return await import(url); } finally { [url, ...more].forEach((u) => URL.revokeObjectURL(u)); }
};
const READ = {
  three([core, main]) {
    const url = URL.createObjectURL(new Blob([core], { type: "text/javascript" }));
    return moduleFrom(main.replaceAll("./three.core.js", url), [url]);
  },
  anime: ([text]) => moduleFrom(text),
  // An old-style script that puts its name on `this`.
  async matter([text]) { const home = {}; new Function(text).call(home); return home.Matter; },
};

export function createLibs({ say, read = READ }) {
  const asked = new Map(); // name -> its promise with resolvers

  function open(name) {
    if (!asked.has(name)) {
      asked.set(name, Promise.withResolvers());
      say({ lib: name });
    }
    return asked.get(name).promise;
  }
  function take({ lib, texts, error }) {
    const one = asked.get(lib);
    if (!error) return one.resolve(read[lib](texts));
    asked.delete(lib);
    one.reject(new Error(`use: ${error}`));
  }
  return { open, take };
}

// What one piece gets: the shared library, with everything it starts put on the piece's own list of `stops`.
export const FIT = {
  three(THREE, { stops, newCanvas }) {
    class WebGLRenderer extends THREE.WebGLRenderer {
      constructor(options = {}) {
        super({ ...options, canvas: options.canvas ?? newCanvas() });
        stops.push(() => { this.setAnimationLoop(null); this.dispose(); });
      }
    }
    return { ...THREE, WebGLRenderer };
  },
  anime(anime, { stops, root }) {
    const scope = anime.createScope({ root });
    stops.push(() => scope.revert());
    // Selectors then mean this piece, and the scope keeps what was made.
    const scoped = (things) => Object.fromEntries(Object.entries(things).map(([name, it]) => (
      [name, typeof it === "function" && /^[a-z$]/.test(name) ? (...args) => scope.execute(() => it(...args)) : it])));
    return { ...scoped(anime), ...Object.fromEntries(["utils", "svg", "text", "waapi"].map((name) => [name, scoped(anime[name])])) };
  },
  matter(Matter, { stops }) {
    const { Runner, Render } = Matter;
    const runner = (...args) => { const one = Runner.run(...args); stops.push(() => Runner.stop(one)); return one; };
    const render = (one) => { Render.run(one); stops.push(() => Render.stop(one)); };
    return { ...Matter, Runner: { ...Runner, run: runner }, Render: { ...Render, run: render } };
  },
};
