// Finds out whether the code of a new piece works, before anyone sees it.
import { checkScript } from "../public/piece-scope.js";
import { browserScripts } from "./sandbox/extract.mjs";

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

// Resolves to null, or to what is wrong in words for the model that wrote it.
// `dryRun(code)` tries server code; when the sandbox itself is out of order, that is no fault of the code and is thrown.
export async function faultIn({ html, code }, dryRun) {
  const broken = brokenScript(html);
  if (broken) return `The browser script does not compile: ${broken}`;
  if (!code) return null;
  const { ok, reason, error } = await dryRun(code);
  if (ok) return null;
  if (reason === "down") throw new Error("the sandbox is down");
  return `The server code failed: ${error}`;
}
