// Tells the keeper about a prompt or a sticker. One dialog for all of it, opened by the flag above the page, below a prompt and in the pack.
import { sayName } from "./timeline.js";

const REASONS = [["illegal", "report-illegal"], ["privacy", "report-privacy"], ["scam", "report-scam"], ["other", "report-other"]];
const REFUSED = { fast: "too-fast", unknown: "report-unknown", down: "report-down" };
const FINAL = new Set(["report-sent", "report-none", "report-unknown", "report-down"]); // After these there is nothing left to send.

const make = (tag, text = "") => Object.assign(document.createElement(tag), { textContent: text });
let ids = 0;

// A thing is { kind, id, text, name?, box? }. `things()` are those on the screen, `point(box)` frames one of them, `post(body)` sends.
export function createReport({ $, words, things, point, post }) {
  const { t } = words;
  let list = [], choosing = false, said = null, busy = false, turn = 0;

  const over = () => FINAL.has(said);
  const radios = (box) => [...$(box).querySelectorAll("input")];
  const chosen = (box) => radios(box).find((radio) => radio.checked)?.value;

  // Redrawn choices keep what was chosen, and the focus.
  function drawChoices(box, name, choices) {
    const value = chosen(box), focused = radios(box).find((radio) => radio === document.activeElement)?.value;
    $(box).replaceChildren(...choices.map(([id, parts, onchange]) => {
      const label = make("label"), radio = make("input");
      Object.assign(radio, { type: "radio", name, value: id, required: true, checked: id === value, onchange });
      label.append(radio, ...parts);
      return label;
    }));
    if (focused) radios(box).find((radio) => radio.value === focused)?.focus();
  }

  const theirs = (tag, text) => Object.assign(make(tag, text), { dir: "auto" });
  function draw() {
    $("report-fields").hidden = $("report-send").hidden = over();
    $("report-say").textContent = said ? t(said) : "";
    $("report-say").dataset.kind = said && said !== "report-sent" && said !== "report-none" ? "wrong" : "";
    $("report-send").setAttribute("aria-disabled", busy); // Not "disabled", which would take the focus away.
    $("report-which").hidden = !choosing;
    $("report-what").hidden = choosing || !list.length;
    $("report-what").textContent = choosing ? "" : list[0]?.text ?? "";
  }
  function drawForm() {
    draw();
    drawChoices("report-things", "report-thing", choosing ? list.map(({ id, name, text, box }) => [id, [theirs("b", sayName(name, t)), theirs("q", text)], () => point(box)]) : []);
    drawChoices("report-reasons", "report-reason", REASONS.map(([id, word]) => [id, [make("span", t(word))]]));
  }

  function open(next, empty = null) {
    turn++;
    list = next; choosing = next.length > 1; said = empty; busy = false;
    $("report-reasons").replaceChildren();
    $("report-things").replaceChildren();
    $("report-note").value = "";
    drawForm();
    $("report").showModal();
  }

  async function send() {
    if (busy || over()) return;
    const mine = turn, { kind, id } = choosing ? list.find((one) => one.id === chosen("report-things")) : list[0];
    busy = true; said = null;
    draw();
    let word = "retry";
    try {
      const res = await post({ kind, id, reason: chosen("report-reasons"), note: $("report-note").value.trim() });
      word = res.ok ? "report-sent" : REFUSED[(await res.json()).error] ?? "retry";
    } catch (e) {
      console.warn(e.message);
    }
    if (mine !== turn) return; // Closed meanwhile, or about something else by now.
    busy = false; said = word;
    draw();
    if (over()) $("report-close").focus(); // The button that had the focus is gone.
  }

  $("report-form").onsubmit = (e) => { e.preventDefault(); return send(); };
  $("report-close").onclick = () => $("report").close();
  $("report").addEventListener("close", () => {
    turn++;
    list = []; choosing = busy = false; said = null;
    point(null);
    drawForm();
  });
  $("flag").onclick = () => {
    const here = things().filter((one, i, all) => all.findIndex(({ id }) => id === one.id) === i); // A prompt that made several pieces is there once.
    open(here, here.length ? null : "report-none");
  };

  return {
    open,
    // The button beside `prompt`, the element with the words it is about.
    flag(thing, prompt) {
      const button = make("button", t("report"));
      button.type = "button";
      button.className = "flag";
      prompt.id ||= `reported-${++ids}`;
      button.setAttribute("aria-describedby", prompt.id);
      button.onclick = () => open([thing]);
      return button;
    },
    // These were taken down: the form may not show them any longer.
    drop(gone) {
      const out = new Set(gone), left = list.filter(({ id }) => !out.has(id));
      if (left.length === list.length) return;
      if (choosing && out.has(chosen("report-things"))) point(null);
      list = left;
      if (!left.length && !over()) { turn++; choosing = busy = false; said = "report-down"; }
      drawForm();
      if (over()) $("report-close").focus();
    },
    retell: drawForm,
  };
}
