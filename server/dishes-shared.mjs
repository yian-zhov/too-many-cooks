// Two demo dishes that use shared data. They say little, because everyone sees them whatever their language.
export const guestbook = String.raw`<style>
:host{display:flex;flex-direction:column;gap:8px;padding:14px;box-sizing:border-box;border-radius:22px;background:#ffd60a;color:#0b0b0f;font:600 15px/1.35 system-ui}
ul{flex:1;min-height:0;overflow-y:auto;margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px}
li{align-self:flex-start;max-width:95%;padding:7px 12px;border-radius:14px;background:#fff;overflow-wrap:anywhere;animation:pop .35s cubic-bezier(.2,1.5,.4,1)}
div{display:flex;gap:6px}
input{flex:1;min-width:0;padding:10px 14px;border:3px solid #0b0b0f;border-radius:99px;font:inherit}
button{width:46px;border:0;border-radius:99px;background:#0b0b0f;color:#ffd60a;font:800 20px system-ui;cursor:pointer}
@keyframes pop{from{transform:scale(.5)}}
</style>
<ul></ul>
<div><input maxlength="120" placeholder="💬" aria-label="💬"><button aria-label="➤">➤</button></div>
<script>
const list = root.querySelector("ul"), input = root.querySelector("input"), button = root.querySelector("button");
shared.on("notes", (notes = []) => {
  list.replaceChildren(...notes.map((text) => {
    const li = document.createElement("li");
    li.textContent = text;
    return li;
  }));
  list.scrollTop = list.scrollHeight;
});
async function post() {
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  if (!(await shared.push("notes", text))) input.value = text;
}
button.addEventListener("click", post);
input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) post(); });
</script>`;

export const score = String.raw`<style>
:host{border-radius:22px;background:#0b0b0f;color:#fff;font:700 15px/1.4 system-ui;user-select:none}
#field{position:absolute;inset:0;overflow:hidden}
#target{position:absolute;width:64px;height:64px;margin:-32px;border:0;border-radius:50%;background:#c6ff00;font-size:34px;line-height:64px;padding:0;cursor:pointer;transition:left .12s,top .12s;touch-action:manipulation}
#target:active{scale:.85}
ol{position:absolute;top:12px;left:16px;margin:0;padding:0;list-style:none;pointer-events:none}
li:first-child{color:#c6ff00;font-size:20px}
.me::after{content:" ◀"}
i{position:absolute;font-style:normal;pointer-events:none;animation:up .9s ease-out both}
@keyframes up{to{transform:translateY(-70px);opacity:0}}
</style>
<div id="field"><button id="target" aria-label="+1">🎯</button></div>
<ol></ol>
<script>
const field = root.querySelector("#field"), target = root.querySelector("#target"), board = root.querySelector("ol");
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const me = pick(["🦊", "🐼", "🐸", "🐙", "🦄", "🐯", "🐧", "🐝"]) + (1 + Math.floor(Math.random() * 20));
shared.on("spot", ([x, y] = [50, 60]) => { target.style.left = x + "%"; target.style.top = y + "%"; });
shared.on("*", () => {
  const players = Object.entries(shared.all()).filter(([key]) => key !== "spot").sort((a, b) => b[1] - a[1]).slice(0, 5);
  board.replaceChildren(...players.map(([name, points]) => {
    const li = document.createElement("li");
    li.textContent = name + "  " + points;
    if (name === me) li.className = "me";
    return li;
  }));
});
shared.onMessage(({ x, y, who }) => {
  const plus = document.createElement("i");
  plus.textContent = who + " +1";
  plus.style.left = x + "%"; plus.style.top = y + "%";
  field.append(plus);
  setTimeout(() => plus.remove(), 900);
});
target.addEventListener("click", () => {
  shared.add(me, 1);
  shared.send({ x: parseFloat(target.style.left) || 50, y: parseFloat(target.style.top) || 60, who: me });
  shared.set("spot", [12 + Math.random() * 76, 35 + Math.random() * 52]);
});
</script>`;
