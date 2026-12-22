// Closes the ways out of the stage that its content security policy leaves open. This runs before any of the crowd's code.
export function closeDoors(win) {
  const { apply, defineProperty } = Reflect;
  // Not just emptied: a piece that asks `"setHTML" in Element.prototype` first shall do without. Where this fails it throws, and the stage does not start.
  const close = (home, ...names) => { for (const name of names) if (home && name in home) delete home[name]; };
  // WebRTC talks to any address, whatever the policy says.
  close(win, "RTCPeerConnection", "webkitRTCPeerConnection");
  // These would take away every listener on the window, so also those of the guard.
  close(win.Document?.prototype, "open", "write", "writeln");
  // The browser asks before it hands over the clipboard, and people say yes.
  close(win.Clipboard?.prototype, "read", "readText");
  // Hands over what is typed without any event on the window.
  close(win, "EditContext");
  // The guard has to find the field someone types in, so there are no closed shadow roots. Every way to turn a text into elements can make one,
  // except these four. Browsers get new ones, so whatever else has such a name is closed.
  const harmless = ["innerHTML", "outerHTML", "getHTML", "insertAdjacentHTML"];
  for (const home of [win.Document, win.Document?.prototype, win.Element?.prototype, win.ShadowRoot?.prototype]) if (home) close(home, ...Object.getOwnPropertyNames(home).filter((name) => name.includes("HTML") && !harmless.includes(name)));
  const attach = win.Element?.prototype.attachShadow;
  if (attach) defineProperty(win.Element.prototype, "attachShadow", { value(init) { return apply(attach, this, [{ ...init, mode: "open" }]); }, writable: false, configurable: false });
}
