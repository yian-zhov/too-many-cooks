// Does the first call find the right piece, and does it know when to think? In the words people really use.
import { THEME } from "../public/place.js";
import { NEW } from "./eval-cases.mjs";
import { FULL, MARIO, ME, MILK, OTHERS, SOMEONE } from "./eval-scenes.mjs";

const [M1, M2, M3] = MARIO;
const counter = { name: "counter", box: [5, 60, 20, 20], author: ME, prompt: "放一个按钮,点一下数字加一", html: `<button>0</button><script>root.querySelector("b").onclick = () => {};</script>` };
const mine = (name, prompt) => ({ ...OTHERS.find((p) => p.name === name), author: ME, prompt });

// `start` is what happened before. `think` is what is right, or null if both are; `target` the piece it is about; null if more than one is.
const about = (start, target, think) => (id, prompt, more) => ({ id, prompt, start, target, think, action: "put", ...more });
const game = [...OTHERS, M1, M2, M3];
const bug = about(game, "mario", true);
const title = [...OTHERS, M1, mine("title", "把标题改成红色")], cat = [...OTHERS, M1, mine("cat", "把猫变大")], clock = [...OTHERS, M1, mine("clock", "加一个时钟")];
const dressed = [...game, { name: "effects", box: [0, 0, 100, 100], author: SOMEONE, prompt: "换成迪斯科的感觉", html: "<style>.page{filter:hue-rotate(90deg)}</style>" }];
const themed = [...game, { name: THEME, box: [0, 0, 100, 100], author: SOMEONE, prompt: "全部换成手写字", html: "<style>*{font-family:cursive!important}</style>" }];
const move = about(game, "*", false), theme = about(game, THEME, false);

export const TRIAGE_CASES = [
  // Has to think.
  about([...OTHERS, M1], "mario", true)("short-zh", "你这个任务流程太短了"),
  about([...OTHERS, M1, M2], "mario", true)("rewind-zh", "我的人物为什么一直回溯，不能正常游戏？"),
  bug("mushrooms-zh", "蘑菇怪都不动了"),
  bug("still-broken-zh", "还是不行啊"),
  bug("no-jump-en", "why can't I jump anymore"),
  bug("second-level-en", "add a second level"),
  bug("too-easy-zh", "太简单了,加点难度"),
  bug("together-zh", "能不能让大家一起玩"),
  about(title, "title", true)("still-not-red-en", "still not red"),
  about(title, "title", true)("not-pink-zh", "我说的是红色不是粉色!"),
  about(title, "cat", true)("cat-gone-zh", "你一改标题,猫就不会点头了"),
  about([...OTHERS, counter], "counter", true)("no-reaction-zh", "点了没反应"),
  about(game, NEW, true)("gomoku-zh", "加一个双人对战的五子棋"),
  about(game, NEW, true)("snake-en", "Make a snake game with a high score everyone shares"),
  about(game, "clock", true)("time-zones-zh", "让时钟可以切换时区"),
  about(game, "rain", true)("rain-stopped-en", "the rain stopped moving"),
  about([...FULL, M3], "mario", true)("full-mushrooms-zh", "蘑菇怪都不动了"),
  // Need not.
  about(title, "title", false)("redder-zh", "红一点"),
  about(title, "title", false)("bigger-zh", "再大一点"),
  about(cat, "cat", false)("even-bigger-en", "even bigger"),
  about(clock, "clock", false)("it-bigger-zh", "把它改大一点"),
  about(cat, "cat", false)("other-color-zh", "换个颜色"),
  about(game, "background", false)("dark-blue-zh", "把背景换成深蓝"),
  about(game, "title", false)("thinner-en", "make the title font thinner"),
  about(game, "title", false)("title-text-zh", "标题改成「今晚吃什么」"),
  about(game, NEW, false)("cloud-zh", "加一朵云"),
  about(game, NEW, false)("hello-en", "Write HELLO in the top left corner"),
  about(game, NEW, false)("smiley-zh", "在右下角放一个笑脸"),
  about([...FULL, M3], MILK, false)("full-milk-zh", "把写着买牛奶的便签改成绿色"),
  // The game draws its own sky, and a new backdrop would lie behind it.
  about(game, "mario", false)("sky-zh", "把天空改成紫色"),
  about(game, "mario", false)("sky-en", "make the sky orange like a sunset"),
  about(game, "mario", false)("ground-zh", "把地面砖块改成蓝色"),
  about(cat, "mario", false)("flag-zh", "把旗杆改成金色"),
  // What is named outright wins over what was asked for last.
  about(game, "title", false)("title-red-zh", "标题改成红色"),
  about(game, "title", false)("title-green-en", "turn the title green"),
  about(game, "cat", false)("cat-orange-zh", "猫改成橘色"),
  about(game, "rain", false)("rain-red-zh", "雨换成红色的"),
  about(game, "clock", false)("no-clock-zh", "把时钟删掉", { action: "remove" }),
  about(game, "*", false)("clear-en", "clear everything", { action: "wipe" }),
  // Only where things lie. "The cat to the left" was a change of the piece until one prompt could move things without writing code.
  move("cat-left-zh", "把猫移到左边", { action: "move" }),
  move("clock-below-zh", "时钟挪到标题下面去", { action: "move" }),
  move("breathing-room-en", "everything is so cramped, spread it out a little", { action: "move", think: null }),
  about(FULL, "*", null)("tidy-memos-zh", "便签贴得乱七八糟,码整齐", { action: "move" }),
  // One look for the insides of all pieces.
  theme("neon-zh", "所有按钮和文字都换成霓虹灯招牌那种样子"),
  theme("newspaper-en", "buttons, text, boxes: all of it like something printed in an old newspaper"),
  about(themed, THEME, null)("bigger-letters-zh", "所有的字都再大一号,手写体留着"),
  about(themed, THEME, false)("theme-off-zh", "手写字看腻了,恢复每样东西自己原来的样子", { action: "remove" }),
  // Close to both, but one piece, the backdrop, or the page as one picture.
  about(game, "title", false)("title-pixel-zh", "标题换成像素字体"),
  about(game, "background", null)("pixel-city-zh", "背景换成一座像素风的城市"),
  about(game, "effects", null)("old-cinema-en", "put a flickering old cinema look over the whole screen"),
  // Done to everything on the page. An ordinary piece cannot reach the others.
  about(game, "effects", null)("quake-zh", "整个网页像地震一样抖起来"),
  about(game, "effects", null)("silent-movie-en", "turn the entire site into a black and white silent movie"),
  about(game, "effects", null)("upside-down-en", "flip everything upside down"),
  about(game, "effects", null)("float-zh", "重力失灵了，所有东西都飘起来"),
  about(dressed, "effects", false)("effects-off-zh", "把特效去掉", { action: "remove" }),
  // One more thing on the page, or one thing that is there.
  about(game, NEW, false)("snow-zh", "下雪吧"),
  about(game, NEW, false)("leaves-en", "autumn leaves falling all over the page"),
  about(game, "background", false)("red-background-zh", "背景改成红色"),
  about(game, "cat", null)("cat-shiver-en", "make the cat shiver like it's freezing"),
];
