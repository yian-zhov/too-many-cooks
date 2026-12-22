// Asks for a sticker and passes on each line of the answer as it comes. Resolves to the last one: { stage: "live" | "failed", ... },
// { error } if the server took no order, or { lost: true } if the line broke, when nobody here knows what became of it.
export async function orderSticker(ask, onNews) {
  let last = null;
  try {
    const res = await ask();
    if (!res.ok) {
      const { error = `answered ${res.status}` } = await res.json(); // A server in trouble gives no reason.
      return { error };
    }
    let text = "";
    for (const reader = res.body.pipeThrough(new TextDecoderStream()).getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (text + value).split("\n");
      text = lines.pop();
      for (const line of lines) { last = JSON.parse(line); onNews(last); }
    }
  } catch (e) {
    console.warn(e.message);
  }
  return ["live", "failed"].includes(last?.stage) ? last : { lost: true };
}
