// The keeper's page: the login, the list of what was reported, and one thing at a time with what can be done about it.
import { actions, facts, holders, more, row, rowId, stillUp, titleOf, versionId } from "./draw.js";
import { canShow, createPreview } from "./preview.js";

const $ = (id) => document.getElementById(id);
const DONE = { takedown: "Taken down. Nobody can see it any more.", allow: "The takedown is undone.", ignore: "Ignored. It comes back if someone else reports it." };
const REFUSED = { 404: "The site no longer has it.", 409: "Nothing changed: it was that way already." };

let items = [], item = null; // The whole list, and what is open.
let asked = 0, busy = false; // The newest wish to open something, and whether an action is on its way.
const say = (text) => { $("say").textContent = text; };
const preview = createPreview({ home: $("screen"), stage: document.querySelector("meta[name=stage]").content, onHang() { endPreview(); say("The preview stopped answering and was closed."); } });

// The answer as { status, body }, or null after saying why there is none.
async function ask(path, body) {
  try {
    const res = await fetch(`/admin/${path}`, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const answer = { status: res.status, body: await res.json() };
    if (answer.status >= 500) throw new Error(`${path} answered ${answer.status}`);
    if (answer.status !== 401 || path === "login") return answer;
    askForKey($("desk").hidden ? "" : "Your login has ended. Log in again.");
  } catch (e) {
    console.error(e);
    say(body ? "The server did not answer. Refresh to see whether it was done." : "The server did not answer. Try again.");
  }
  return null;
}

// Everything of strangers goes first: a script that still ran could take the focus while the key is pasted.
function askForKey(why) {
  closeItem();
  items = [];
  $("list").replaceChildren();
  $("desk").hidden = $("refresh").hidden = $("logout").hidden = true;
  $("login").hidden = false;
  $("wrong").textContent = why;
  say("");
  $("key").focus();
}

function drawList() {
  const which = $("which").value, shown = items.filter((one) => which === "all" || one.state === which);
  const isOpen = (one) => item?.kind === one.kind && item.id === one.id;
  $("list").replaceChildren(...shown.map((one) => row(one, { current: isOpen(one), open: () => open(one) })));
  $("none").hidden = shown.length > 0;
}

async function load() {
  const answer = await ask("list");
  if (!answer) return false;
  items = answer.body.items;
  $("login").hidden = true;
  $("desk").hidden = $("refresh").hidden = $("logout").hidden = false;
  drawList();
  return true;
}

function endPreview() {
  preview.close();
  $("show").textContent = "Show the preview";
  $("use").hidden = $("use-note").hidden = true;
  $("use").setAttribute("aria-pressed", "false");
}

function closeItem() {
  asked++;
  item = null;
  endPreview();
  $("item").hidden = true;
  for (const id of ["title", "facts", "actions", "holders", "more"]) $(id).replaceChildren();
}

function drawItem() {
  const { kind, id } = item;
  $("title").textContent = titleOf(item.text);
  $("facts").textContent = facts(item);
  $("actions").replaceChildren(...actions(item, (action) => act({ kind, id }, action, "title")));
  $("show").hidden = $("warning").hidden = !canShow(item);
  $("no-preview").hidden = canShow(item) || Boolean(item.moved?.length);
  const does = {
    open: (version) => open({ kind: "job", id: version }),
    act: (version, action) => act({ kind: "job", id: version }, action, versionId(version)),
  };
  $("holders").replaceChildren(...holders(item, does));
  $("more").replaceChildren(...more(item, does));
  $("item").hidden = false;
}

// Reads one thing and draws it. False if there was no answer, or something else was opened meanwhile.
async function read({ kind, id }) {
  const mine = ++asked, answer = await ask(`item?${new URLSearchParams({ kind, id })}`);
  if (!answer || mine !== asked) return false;
  if (answer.status !== 200) { say(REFUSED[answer.status]); return false; }
  if (item?.kind !== kind || item.id !== id) endPreview();
  item = answer.body;
  drawItem();
  drawList();
  return true;
}

async function open(one) {
  say("");
  if (await read(one)) $("title").focus();
}

// The buttons are drawn anew after an action, so the focus goes to the heading of what they were about.
async function act(target, action, heading) {
  if (busy) return;
  busy = true;
  try {
    const answer = await ask("act", { ...target, action });
    if (!answer) return;
    say(answer.status === 200 ? DONE[action] : REFUSED[answer.status]);
    if (!await load() || !item || !await read(item)) return;
    const left = item.state === "down" ? stillUp(item) : 0;
    if (answer.status === 200 && action === "takedown" && left) say(`${DONE.takedown} ${left} later ${left === 1 ? "version" : "versions"} may still hold some of it. Decide on each below.`);
    $(heading)?.focus();
  } finally { busy = false; }
}

$("login").onsubmit = async (e) => {
  e.preventDefault();
  const answer = await ask("login", { key: $("key").value });
  if (!answer) return;
  if (answer.status !== 200) {
    $("wrong").textContent = "That is not the key.";
    $("key").setAttribute("aria-invalid", "true");
    return $("key").focus();
  }
  $("key").value = $("wrong").textContent = "";
  $("key").removeAttribute("aria-invalid");
  if (await load()) $("which").focus();
};
$("logout").onclick = async () => { if (await ask("logout", {})) askForKey(""); };
$("refresh").onclick = async () => {
  if (await load() && (!item || await read(item))) say(`Up to date. Waiting: ${items.filter((one) => one.state === "open").length}.`);
};
$("which").onchange = drawList;
$("back").onclick = () => {
  const was = rowId(item);
  closeItem();
  drawList();
  ($(was) ?? $("which")).focus(); // Its row may have left the list by now.
};
$("show").onclick = () => {
  if ($("screen").children.length) return endPreview();
  preview.show(item);
  $("show").textContent = "Close the preview";
  $("use").hidden = $("use-note").hidden = item.kind === "sticker";
};
$("use").onclick = () => {
  const on = $("use").getAttribute("aria-pressed") !== "true";
  preview.allowUse(on);
  $("use").setAttribute("aria-pressed", String(on));
};

load();
