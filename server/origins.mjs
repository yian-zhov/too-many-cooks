// The two origins and what each may do. They are known once the server has its port, because PORT=0 takes any free one.
// Two on purpose: the crowd's code lives on the second one, in its own process.
// {n} changes every time a browser rebuilds the stage, because the old origin's process may still be stuck.
export function originsFor({ SHELL_ORIGIN, STAGE_ORIGIN }, port) {
  const shell = SHELL_ORIGIN ?? `http://localhost:${port}`;
  const stage = STAGE_ORIGIN ?? `http://s{n}.localhost:${port}`;
  if (!/^https?:\/\/[^./]*\{n\}[^./]*\./.test(stage)) throw new Error("STAGE_ORIGIN needs {n} in its first label");
  return {
    shell, stage,
    shellPolicy: `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src ${stage.replace(/[^./]*\{n\}[^./]*/, "*")}; frame-ancestors 'none'`,
    stagePolicy: `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; form-action 'none'; frame-ancestors ${shell}`,
  };
}
