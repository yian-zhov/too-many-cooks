// The libraries pieces may use. The shell fetches them once and hands their text to the stage, which has no network.
export const LIBS = {
  three: ["three-0.187.0/three.core.js", "three-0.187.0/three.module.js"],
  anime: ["animejs-4.5.0/anime.esm.min.js"],
  matter: ["matter-js-0.20.0/matter.min.js"],
};

// open(name) resolves to the message for the stage. The name comes from the crowd's code.
export function createLibrary(getText) {
  const fetched = new Map(); // name -> promise of its texts

  return async function open(name) {
    if (typeof name !== "string" || !Object.hasOwn(LIBS, name)) return { lib: name, error: `there is no "${name}", only ${Object.keys(LIBS).join(", ")}` };
    if (!fetched.has(name)) fetched.set(name, Promise.all(LIBS[name].map((file) => getText(`/lib/${file}`))));
    try {
      return { lib: name, texts: await fetched.get(name) };
    } catch (e) {
      fetched.delete(name); // The next piece that asks may have better luck.
      return { lib: name, error: e.message };
    }
  };
}
