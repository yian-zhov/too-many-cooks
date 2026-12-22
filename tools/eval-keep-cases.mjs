// Whether a model that changes a script uses `keep` as it should: what it left alone goes on, what it changed takes effect,
// and state that was in plain variables moves in. Judged by letting the new version take over from the old one.
import { ME, OTHERS } from "./eval-scenes.mjs";

const ship = (state, own) => `<style>canvas{width:100%;height:100%}</style>
<canvas width="600" height="300" aria-label="Ship"></canvas>
<script>
const g = root.querySelector("canvas").getContext("2d"), keys = {};
addEventListener("keydown", (e) => { keys[e.code] = true; });
addEventListener("keyup", (e) => { keys[e.code] = false; });
${state}
function frame() {
  if (keys.ArrowRight) ${own}x += ${own}speed;
  if (keys.ArrowLeft) ${own}x -= ${own}speed;
  ${own}x = Math.max(0, Math.min(580, ${own}x));
  for (const star of ${own}stars) {
    star.y += 2;
    if (star.y > 300) { star.y = 0; star.x = Math.random() * 600; }
    if (star.y > 260 && Math.abs(star.x - ${own}x) < 20) { ${own}score += 1; star.y = 0; }
  }
  g.fillStyle = "#101030";
  g.fillRect(0, 0, 600, 300);
  g.fillStyle = "gold";
  for (const star of ${own}stars) g.fillRect(star.x, star.y, 6, 6);
  g.fillStyle = "white";
  g.fillRect(${own}x, 270, 20, 20);
  g.fillText("Score " + ${own}score, 10, 20);
  requestAnimationFrame(frame);
}
frame();
</script>`;
const STARS = "Array.from({ length: 8 }, (_, i) => ({ x: 40 + i * 70, y: i * 30 }))";
export const KEPT_SHIP = ship(`const game = keep("game", () => ({ x: 40, speed: 2, score: 0, stars: ${STARS} }));`, "game.");
export const PLAIN_SHIP = ship(`let x = 40, speed = 2, score = 0;\nconst stars = ${STARS};`, "");

const start = (html) => [...OTHERS, { name: "ship", box: [20, 20, 60, 50], html, author: ME, prompt: "做一个接星星的小飞船游戏" }];
const ask = (prompt) => [{ prompt, target: "ship", think: false }];

export const KEEP_CASES = [
  { id: "keep-faster", start: start(KEPT_SHIP), steps: ask("飞船速度快一倍"), checks: ["changed", "carried", "faster"] },
  { id: "keep-lives", start: start(KEPT_SHIP), steps: ask("加上三条命，漏掉一颗星星就少一条"), checks: ["changed", "carried"] },
  { id: "keep-trail", start: start(KEPT_SHIP), steps: ask("Give the ship a glowing trail behind it"), checks: ["changed", "carried"] },
  { id: "keep-adopt", start: start(PLAIN_SHIP), steps: ask("再加一种会减分的红色陨石"), checks: ["changed", "keeps"] },
];
