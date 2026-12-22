// What a browser script holds as text: all its strings and templates, without the code and the comments between them.
// It does not check the script: that has been compiled before, see server/check-code.mjs.
const SPACE = /(?:\s+|\/\/.*|\/\*[^]*?\*\/)+/y;
const WORD = /[\p{ID_Start}$_\d][\p{ID_Continue}$\u200c\u200d]*/yu;
const QUOTED = /"(?:[^"\\]|\\[^])*"?|'(?:[^'\\]|\\[^])*'?/y; // Takes at least the first quote, so reading always goes on.
const REGEX = /\/(?:[^/\\[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[a-z]*/y;
const STEP = /\+\+|--/y;
const PART = /(?:[^`\\$]|\\[^]|\$(?!\{))*/y; // of a template
const BEFORE_REGEX = new Set("await case delete do else in instanceof new of return throw typeof void yield".split(" "));
const BEFORE_BRACKET = new Set(["if", "while", "for", "with"]);

const plain = (text) => text.replace(/\\([^])/g, (_, c) => (/[nrt\n]/.test(c) ? " " : c));

// `text` is what all of them make when they are put together. A plus between two of them is left out. All other code is an "x", some value that
// nobody knows here. It stands alone unless it is one name, because "a ? b : c" and a list that is joined hold texts that do not touch each other.
// `calls` are [name, string] of every method that is given a string first, such as ["setAttribute", "onclick"].
export function textIn(code) {
  let at = 0;
  const calls = [];
  const take = (pattern) => { pattern.lastIndex = at; const found = pattern.exec(code)?.[0] ?? ""; at += found.length; return found; };

  // Up to the end, or to the brace that closes a part of a template.
  function read(inTemplate) {
    const brackets = []; // What stands before each round one that is open.
    let text = "", between = "", depth = 0;
    let last = "", method = ""; // The last thing that is no space, and the method that is being called.
    const put = (more) => { text += (/^\+?$/.test(between) ? "" : /^\+[x.]+\+$/.test(between) ? "x" : " x ") + more; between = ""; };
    while (at < code.length) {
      if (take(SPACE)) continue;
      const c = code[at];
      if (c === '"' || c === "'") {
        const said = plain(take(QUOTED).slice(1, -1));
        if (last === "(" && method) calls.push([method, said]);
        put(said);
        last = '"';
        continue;
      }
      if (c === "`") {
        const said = template();
        if (last === "(" && method) calls.push([method, said]);
        put(said);
        last = '"';
        continue;
      }
      // After a value it divides, everywhere else it opens a regular expression.
      const word = take(WORD) || (c === "/" && !/^(?:["\])]|[\p{ID_Continue}$]+)$/u.test(BEFORE_REGEX.has(last) ? "" : last) ? take(REGEX) : "");
      if (word) {
        between += "x";
        method = last === "." ? word : "";
        last = word[0] === "/" ? '"' : word;
        continue;
      }
      if (take(STEP)) { last = '"'; continue; } // i++ / 2
      at++;
      if (c === "}" && inTemplate && !depth) break;
      if (c === "{") depth++;
      if (c === "}") depth--;
      if (c === "(") brackets.push(last);
      else method = "";
      last = c === ")" && BEFORE_BRACKET.has(brackets.pop()) ? ";" : c; // if (x) /y/.test(z)
      between += c;
    }
    return text;
  }
  function template() {
    let text = "";
    for (at++; ;) {
      text += plain(take(PART));
      if (code[at] !== "$") break;
      at += 2;
      const inside = read(true);
      text += inside.trim() ? ` ${inside} ` : "x";
    }
    at++;
    return text;
  }
  return { text: read(false), calls };
}
