// The two origins and what each may do. They are known once the server has its port, because PORT=0 takes any free one.
// Two on purpose: the crowd's code lives on the second one, in its own process.
// {n} changes every time a browser rebuilds the stage, because the old origin's process may still be stuck.
// `stageScripts` are the hashes of the scripts that are written into the stage and the trial. No other script in the text of a page runs there,
// so a frame that a piece puts into the stage is dead: it would have a window of its own, without the guard of public/stage-guard.js.
export function originsFor({ SHELL_ORIGIN, STAGE_ORIGIN }, port, stageScripts = []) {
  const shell = SHELL_ORIGIN ?? `http://localhost:${port}`;
  const stage = STAGE_ORIGIN ?? `http://s{n}.localhost:${port}`;
  if (!/^https?:\/\/[^./]*\{n\}[^./]*\./.test(stage)) throw new Error("STAGE_ORIGIN needs {n} in its first label");
  return {
    shell, stage,
    // For public/ask-worker.js alone, which is handed the player's key: it may run the TLS library and open tunnels, and reaches nothing else.
    // The page's own policy allows no WebAssembly.
    workerPolicy: `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src ${shell}/lib/ ${shell.replace(/^http/, "ws")}/wire/`,
    shellPolicy: `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src ${stage.replace(/[^./]*\{n\}[^./]*/, "*")}; frame-ancestors 'none'`,
    stagePolicy: `sandbox allow-scripts; default-src 'none'; script-src ${stageScripts.map((hash) => `'sha256-${hash}' `).join("")}'unsafe-eval' blob:; worker-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; form-action 'none'; frame-ancestors ${shell}`,
  };
}
