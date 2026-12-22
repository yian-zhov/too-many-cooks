// Finds out whether the code of a new piece works, before anyone sees it.
import { checkScript } from "../public/piece-scope.js";
import { browserScripts, withoutScripts } from "./sandbox/extract.mjs";
import { textIn } from "./script-text.mjs";

// Compiles each script exactly as the stage does, without running it. Returns the first error, or null.
export function brokenScript(html) {
  for (const code of browserScripts(html)) {
    try {
      checkScript(code);
    } catch (err) {
      return err.message;
    }
  }
  return null;
}

const TAG = /<[a-z][\w:-]*(?=[\s/])(?:[^>"']|"[^"]*"|'[^']*')*/gi, HANDLER = /[\s/"'](on(?!line\b)[a-z]{3,})\s*=/i;
// The same in what a script writes, where "<" may also mean less. So there everything from the tag to the handler has to be attributes.
const OPENS = /<[a-z][\w:-]*/gi, NEXT = /[\s/]*([\w:@.-]+)(?:\s*=\s*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s"'>]*))?/y, NAME = /^on(?!line$)[a-z]{3,}$/i;
const COMMENT = /<!--[^]*?(?:-->|$)|<style\b[^]*?(?:<\/style\s*>|$)/gi;

// The name of a handler that stands in an attribute, also in the HTML that a script writes, or null.
// The stage runs only its own scripts, see server/origins.mjs, so such a handler would do nothing and nobody would hear of it.
export function deadHandler(html) {
  for (const [tag] of withoutScripts(html).replace(COMMENT, "").matchAll(TAG)) {
    const found = HANDLER.exec(tag.replace(/=\s*("[^"]*"|'[^']*')/g, '=""'));
    if (found) return found[1];
  }
  for (const code of browserScripts(html)) {
    const { text, calls } = textIn(code), found = handlerIn(text) ?? calls.find(([method, name]) => method === "setAttribute" && NAME.test(name))?.[1];
    if (found) return found;
  }
  return null;
}
function handlerIn(text) {
  for (const { index, 0: tag } of text.matchAll(OPENS)) {
    NEXT.lastIndex = index + tag.length;
    for (let at = NEXT.lastIndex, next; (next = NEXT.exec(text)); at = NEXT.lastIndex) {
      if (NAME.test(next[1]) && text.slice(at, NEXT.lastIndex).includes("=")) return next[1];
    }
  }
  return null;
}

// Resolves to null, or to what is wrong in words for the model that wrote it.
// `dryRun(code)` tries server code; when the sandbox itself is out of order, that is no fault of the code and is thrown.
export async function faultIn({ html, code }, dryRun) {
  const broken = brokenScript(html);
  if (broken) return `The browser script does not compile: ${broken}`;
  const dead = deadHandler(html);
  if (dead) return `There is a handler in an attribute, ${dead}="...". Those never run here, so whatever it is for would not work. Take every such attribute out and use addEventListener("${dead.slice(2).toLowerCase()}", ...) in the browser script instead, also for elements the script makes.`;
  if (!code) return null;
  const { ok, reason, error } = await dryRun(code);
  if (ok) return null;
  if (reason === "down") throw new Error("the sandbox is down");
  return `The server code failed: ${error}`;
}
