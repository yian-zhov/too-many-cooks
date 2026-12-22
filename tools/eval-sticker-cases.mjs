// Stickers in the words people use: a plain thing, a mood, a pun, words in the picture, and more than fits.
const ask = (id, prompt) => ({ id, prompt, start: [], steps: [{ prompt }] });

export const STICKER_CASES = [
  ask("dumpling-zh", "一个跳舞的饺子"), ask("cat-zh", "生气的猫拍桌子"), ask("melon-zh", "吃瓜群众"), ask("cry-zh", "笑到流泪的土豆"), ask("words-zh", "写着“加班”的闹钟在尖叫"),
  ask("avocado-en", "a dancing avocado"), ask("rocket-en", "rocket taking off with flames"), ask("coffee-en", "sleepy coffee cup, monday mood"),
  ask("lol-en", "the word LOL bouncing like jelly"), ask("busy-en", "a disco ball with a chicken riding a unicorn on fire and fireworks everywhere"),
];
