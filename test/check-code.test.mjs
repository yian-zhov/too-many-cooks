// What is found out about new code before anyone sees it: here, handlers that the stage would never run.
import test from "node:test";
import assert from "node:assert/strict";
import { faultIn } from "../server/check-code.mjs";
import { createKitchen } from "../server/kitchen.mjs";
import { createWorld } from "../server/world.mjs";
import { planText } from "./fake-model.mjs";
import { setTimeout as sleep } from "node:timers/promises";

const faultOf = (html) => faultIn({ html, code: "" });

test("a handler in an attribute is told to the model by its name", async () => {
  const bad = {
    click: ['<button onclick="go()">x</button>', "<button class='a>b' OnClick = go()>x</button>", `<svg><circle r="3"\nonclick='x()'/></svg>`, `<b>x</b><script>root.innerHTML = '<button onclick="go()">x</button>';</script>`, "<script>list.innerHTML = items.map((i) => `<li class=\"${i.c}\" onclick=\"pick(${i.n})\">${i.t}</li>`).join('');</script>", `<script>b.setAttribute("onclick", "go()");</script>`],
    error: [`<img src="data:," onerror="alert(1)">`], input: [`<input value="a" oninput="f()">`], keydown: [`<style>b{color:red}</style><input/onkeydown=f()>`],
  };
  for (const [name, list] of Object.entries(bad)) for (const html of list) assert.match(await faultOf(html) ?? "", new RegExp(`attribute, on${name}="[^]*addEventListener\\("${name}"`, "i"), html);
});

// A script as it stands there, with its backslashes, except those before a backtick or ${.
const R = (parts) => `<b>x</b><script>${String.raw(parts).replace(/\\(?=`|\$\{)/g, "")}</script>`;
test("a handler is found however the script puts its HTML together", async () => {
  const bad = [
    R`el.innerHTML = "<button class=\"a\" onclick=\"go()\">x</button>";`,
    R`el.innerHTML = '<button onclick="' + code + '">x</button>';`,
    R`el.innerHTML = "<button " + "onclick='go()'>x</button>";`,
    R`el.innerHTML = "<button class=" + (big ? "a" : "b") + " onclick='go()'>x</button>";`,
    R`el.innerHTML = "<li data-n=" + f(a, b) + " onclick='go()'>x</li>";`,
    R`el.innerHTML = ["<button", 'onclick="go()"', ">x</button>"].join(" ");`,
    R`let s = "<button class='a' "; s += "onclick='go()'>x</button>";`,
    R`el.innerHTML = \`<button onclick=go()>x</button>\`;`,
    R`el.innerHTML = \`<ul>\${items.map((i) => \`<li class="\${i.on ? "on" : ""}" onclick="pick(\${i.n})">\${i.t}</li>\`).join("")}</ul>\`;`,
    R`el.innerHTML = \`<button \${busy ? "disabled" : 'onclick="go()"'}>x</button>\`;`,
    R`el.innerHTML = \`<li class=\${name} onclick="go()">x</li>\`;`,
    R`el.innerHTML = \`<b>\${n > 1 ? { a: "}" }.a : \`\${m}\`}</b><button onclick="go()">x</button>\`;`,
    R`if (/["'\`]/.test(t)) f(); el.innerHTML = '<button onclick="go()">x</button>';`,
    R`const r = a / b / c, q = t.replace(/[/"]/g, ""); el.innerHTML = '<button onclick="go()">x</button>';`,
    R`// don't
      /* it's */ el.innerHTML = '<button onclick="go()">x</button>';`,
    R`const half = i++ / 2, tag = "/"; el.innerHTML = \`<\${tag} onclick="go()">x</button>\`;`,
    R`el.innerHTML = "<" + tag + " onclick='go()'>x</button>";`,
    R`el.innerHTML = "<button" + (busy ? " onclick='go()'" : "") + ">x</button>";`,
    R`el.innerHTML = \`<button \${busy ? 'onclick="go()"' : ""}>x</button>\`;`,
    R`if (x) /'/.test(x); el.innerHTML = '<button onclick="go()">x</button>';`,
    R`el.innerHTML = \`\${items.map((i) => { b.setAttribute('onclick', "go()"); return i; })}\`;`,
  ];
  for (const html of bad) assert.match(await faultOf(html) ?? "", /attribute, onclick="/, html);
});

test("code that only looks like a tag with a handler is fine", async () => {
  const fine = [
    R`if (x <w && x) f(); const onColor = "#ff0";`,
    R`for (let i = 0; i<n ; i++) f(); let onText = "ON";`,
    R`for (let i = 0; i <n; i++) { b.onclick = "x"; }`,
    R`// '<button onclick="go()">'
      /* el.setAttribute("onclick", "go()"); <b onclick="x"> */ f();`,
    R`const isBad = /<b onclick="x">/.test(t), more = /[/]<b onclick="x">/i;`,
    R`if (x) /<b onclick="x">/.test(t);`,
    R`const shader = \`for (int i = 0; i <n && i < 9; i++) { vec3 onColor = vec3(1.); }\`;`,
    R`const worker = \`if (x <w && x) f(); const onColor = "#ff0";\`;`,
    R`el.textContent = "write onclick='x' yourself"; el.title = "a > b onclick='x'";`,
    R`const tag = "<b>", label = 'onclick="x"';`,
    R`el.setAttribute("title", "onclick"); el.dataset.on = "onclick";`,
    R`const half = \`\${x <w ? "a" : "b"}\`; const onColor = "#ff0";`,
  ];
  for (const html of fine) assert.equal(await faultOf(html), null, html);
});

test("everything that is not such an attribute is fine", async () => {
  const fine = [`<button class="go">x</button><script>root.querySelector(".go").onclick = () => {}; root.onkeydown = "x";</script>`, `<p title="set onclick=1 here">write onclick="..." like so</p>`, `<!-- <b onclick="x()"> --><i data-onclick="1" online="1" once="2">x</i>`,
    `<style>b::after{content:"<b onclick='x'>"}</style><b>x</b>`, `<script>for (let i = 0; i <n && a.b; i++) { b.onclick = "x"; } el.setAttribute("title", "onclick");</script>`, `<script>const s = "<b>one</b>"; let once = "a", on = 1;</script>`];
  for (const html of fine) assert.equal(await faultOf(html), null, html);
});

test("the model hears of it and puts it right, and the visitors see only what works", async (t) => {
  t.mock.method(console, "warn", () => {});
  const world = createWorld({ history: [] }), orders = [], answers = [`{}\n<button onclick="alert(1)">x</button>`, `{}\n<button>x</button><script>root.querySelector("button").addEventListener("click", () => {});</script>`];
  const kitchen = createKitchen({ world });
  kitchen.submit("a button", "ann", { triage: async () => planText({ target: "knob" }), async *write(order) { orders.push(order); yield answers[orders.length - 1]; } });
  for (let i = 0; i < 400 && !["live", "failed"].includes(kitchen.jobs[0].stage); i++) await sleep(5);
  assert.deepEqual([kitchen.jobs[0].stage, orders.length, /addEventListener/.test(world.pieces["home/knob"].html)], ["live", 2, true]);
  assert.match(orders[1].fix.error, /onclick="\.\.\."/);
});
