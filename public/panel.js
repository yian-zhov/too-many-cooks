// The dialog where a player picks a model and pastes their key. A key is kept only after its provider accepted it.
import { closeOutside } from "./light-dismiss.js";

const VERDICTS = { key: "key-bad", balance: "key-empty", rate: "key-rate", unreachable: "why-model-unreachable", other: "key-other" };

// check(provider, apiKey) resolves to { valid, kind }. onReady runs when a waiting prompt can be sent, or what open() was given as `ready`.
export function createPanel({ $, words, providers, keys, check, onReady }) {
  const { t } = words;
  let waiting = false; // A prompt is waiting for a key.
  let next = onReady;
  let trip = null; // The key check under way. Only the newest one may answer.
  let verdict = null; // What to say about the key, as a word's name.

  function radios(box, name, items, chosen, onPick) {
    box.replaceChildren(...items.map((item) => {
      const [label, input, text] = ["label", "input", "span"].map((tag) => document.createElement(tag));
      Object.assign(input, { type: "radio", name, value: item.id, checked: item.id === chosen.id });
      input.onchange = () => onPick(item);
      text.textContent = item.name;
      label.append(input, text);
      return label;
    }));
  }

  function drawButton() {
    const { model } = keys.choice();
    $("model").textContent = model.name;
    $("model").setAttribute("aria-label", `${t("panel")}: ${model.name}`);
  }

  function drawKey() {
    const { provider } = keys.choice();
    const saved = keys.has(provider.id);
    const word = verdict ?? (saved ? "key-saved" : null);
    const wrong = word !== null && !["key-saved", "key-checking"].includes(word);
    $("verdict").textContent = word ? t(word) : "";
    $("verdict").dataset.kind = wrong ? "wrong" : "";
    if (wrong) $("apikey").setAttribute("aria-invalid", "true");
    else $("apikey").removeAttribute("aria-invalid");
    $("get").href = provider.keyPage;
    $("get").textContent = t("key-get", { name: provider.name });
    $("forget").hidden = !saved;
    $("key-region").hidden = !provider.regional;
  }

  function drawModels() {
    const { provider, model } = keys.choice();
    radios($("models"), "model", provider.models, model, (m) => { keys.choose(provider.id, m.id); drawButton(); });
  }

  function say(word) { verdict = word; drawKey(); }

  // Whatever was typed or being checked belongs to the old provider.
  function startOver() {
    trip = null;
    $("apikey").value = "";
    say(null);
  }

  function pickProvider(provider) {
    keys.choose(provider.id, provider.models[0].id);
    drawButton();
    drawModels();
    startOver();
  }

  function finish() {
    const send = waiting;
    $("panel").close();
    if (send) next();
  }

  async function tryKey() {
    const apiKey = $("apikey").value.trim();
    const { provider } = keys.choice();
    if (!apiKey) return;
    const mine = (trip = {});
    say("key-checking");
    const { valid, kind } = await check(provider.id, apiKey);
    if (mine !== trip) return;
    trip = null;
    if (!valid) {
      say(VERDICTS[kind]);
      return $("apikey").focus();
    }
    keys.save(provider.id, apiKey);
    startOver();
    if (waiting) finish();
  }

  function open({ wait = false, word = null, ready = onReady } = {}) {
    const { provider } = keys.choice();
    waiting = wait;
    next = ready;
    radios($("providers"), "provider", providers, provider, pickProvider);
    drawModels();
    startOver();
    say(word);
    $("panel").showModal();
    if (word || !keys.has(provider.id)) $("apikey").focus(); // Otherwise a phone would bring up its keyboard just to switch models.
  }

  $("model").onclick = () => open();
  closeOutside($("panel"));
  $("panel").addEventListener("close", () => { waiting = false; startOver(); });
  $("apikey").oninput = ({ inputType }) => {
    trip = null;
    if (inputType === "insertFromPaste") tryKey();
    else say(null);
  };
  $("choose").onsubmit = (e) => {
    e.preventDefault();
    if ($("apikey").value.trim()) return trip ? undefined : tryKey();
    if (keys.has(keys.choice().provider.id)) return finish();
    say("key-missing");
    $("apikey").focus();
  };
  $("forget").onclick = () => {
    keys.forget(keys.choice().provider.id);
    startOver();
    $("apikey").focus();
  };
  drawButton();

  return { open, retell() { drawButton(); drawKey(); } };
}
