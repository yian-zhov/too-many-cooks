// One QuickJS engine in its own WebAssembly memory for each version of a piece. Runs in the child process only.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { newQuickJSWASMModuleFromVariant, newVariant } from "quickjs-emscripten-core";
import base from "@jitl/quickjs-wasmfile-release-sync";
import { guestSource } from "./guest.mjs";
import { LIMITS } from "./limits.mjs";

const JOBS_AT_ONCE = 100;
const wasmModule = await WebAssembly.compile(await readFile(fileURLToPath(import.meta.resolve("@jitl/quickjs-wasmfile-release-sync/wasm"))));
const GUEST = guestSource(LIMITS);

// The engine lost its footing: this instance must not be used again.
class Ended extends Error {
  constructor(reason) { super(reason); this.reason = reason; }
}
function reasonOf(err) {
  if (err instanceof Ended) return err.reason;
  return err instanceof RangeError ? "stack" : "crash"; // RangeError: the host's stack ran out before the engine's did.
}

// Instances are never disposed, only forgotten: tearing down a runtime that ran hostile code can abort (quickjs-emscripten #269).
export async function openInstance() {
  // The maximum equals the start, so V8 refuses to grow it. The engine's own setMemoryLimit does not count everything (#271).
  const wasmMemory = new WebAssembly.Memory({ initial: LIMITS.memoryPages, maximum: LIMITS.memoryPages });
  const quickjs = await newQuickJSWASMModuleFromVariant(newVariant(base, { wasmModule, wasmMemory }));
  const runtime = quickjs.newRuntime();
  let deadline = Infinity, late = false;
  runtime.setMaxStackSize(LIMITS.stackBytes);
  runtime.setInterruptHandler(() => {
    late ||= performance.now() > deadline;
    return late;
  });
  const context = runtime.newContext();
  const step = context.unwrapResult(context.evalCode(GUEST, "guest.js", { type: "global" }));

  // An error that gets past the guest's own try and catch is one the engine lets nobody catch, or a full memory.
  function check(result) {
    if (late) throw new Ended("timeout");
    if (result.error) throw new Ended("memory");
    return result.value;
  }
  function take(name, value = context.undefined) {
    const label = context.newString(name);
    const result = check(context.callFunction(step, context.undefined, label, value));
    label.dispose();
    return result;
  }
  function finishJobs() {
    do check(runtime.executePendingJobs(JOBS_AT_ONCE)); while (runtime.hasPendingJob());
  }
  function collect() {
    const result = take("end");
    if (context.typeof(result) !== "string") throw new Ended("bad-output");
    const length = context.getProp(result, "length");
    if (context.getNumber(length) > LIMITS.output) throw new Ended("bad-output");
    length.dispose();
    const out = context.getString(result);
    result.dispose();
    return out;
  }

  // `code` is the piece's program, given only the first time.
  return function run({ text, code, ms }) {
    deadline = performance.now() + ms;
    try {
      const input = context.newString(text);
      take("begin", input).dispose();
      input.dispose();
      if (code !== undefined) {
        const result = context.evalCode(code, "server.js", { type: "global" });
        if (late) throw new Ended("timeout");
        (result.error ? take("threw", result.error) : result.value).dispose();
      }
      finishJobs();
      return { out: collect() };
    } catch (err) {
      return { fail: reasonOf(err) };
    }
  };
}
