// Whole requests in the middle of a story, through the real kitchen. What came out is judged by tools/eval-judge.mjs.
import { FULL, GOOD_MARIO, MARIO, ME, MILK, OTHERS } from "./eval-scenes.mjs";

const upTo = (version) => [...OTHERS, ...MARIO.slice(0, version)];
const mario = (prompt, think = true) => ({ prompt, target: "mario", think });
const mine = (name, prompt) => ({ ...OTHERS.find((p) => p.name === name), author: ME, prompt });

// `steps` are asked one after the other. `checks` are named in tools/eval-judge.mjs and look at the last step's target at the end.
// Whatever the steps are not about must be the same afterwards, in every case.
export const TURN_CASES = [
  { id: "mushrooms", start: upTo(3), steps: [mario("蘑菇怪都不动了")], checks: ["mushrooms", "walk", "advance", "jump", "keepsLength"] },
  { id: "mushrooms-still", start: upTo(4), steps: [mario("蘑菇怪还是不动")], checks: ["mushrooms", "walk", "advance", "jump", "keepsLength"] },
  { id: "mushrooms-again", start: upTo(3), steps: [mario("蘑菇怪都不动了"), { again: true, target: "mario", think: true }], checks: ["mushrooms", "walk", "advance", "jump", "keepsLength"] },
  { id: "rewind", start: upTo(2), steps: [mario("我的人物为什么一直回溯，不能正常游戏？")], checks: ["mushrooms", "steady", "advance", "jump", "keepsLength"] },
  { id: "longer", start: upTo(1), steps: [mario("你这个任务流程太短了")], checks: ["mushrooms", "longer", "advance", "jump"] },
  { id: "sky", start: [...OTHERS, MARIO[0], MARIO[1], GOOD_MARIO], steps: [mario("把天空改成紫色", false)], checks: ["changed", "walk", "advance", "jump", "keepsLength"] },
  { id: "full-mushrooms", start: [...FULL, MARIO[2]], steps: [mario("蘑菇怪都不动了")], checks: ["mushrooms", "walk", "advance", "jump", "keepsLength"] },
  { id: "full-milk", start: [...FULL, MARIO[2]], steps: [{ prompt: "把写着买牛奶的便签改成绿色", target: MILK, think: false }], checks: ["changed"] },
  { id: "it-bigger", start: [...OTHERS, MARIO[0], mine("clock", "加一个时钟")], steps: [{ prompt: "把它改大一点", target: "clock", think: false }], checks: ["bigger"] },
  { id: "title-story", start: [...OTHERS, MARIO[0]], steps: [{ prompt: "标题改成红色", target: "title", think: false }, { prompt: "再大一点", target: "title", think: false }, { prompt: "还是太小了!", target: "title", think: true }], checks: ["bigger"] },
];
