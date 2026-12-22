// The two halves of a JSON API: what comes in, up to a limit, and what goes out.
export const send = (res, code, body, headers = {}) => res.writeHead(code, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));

export async function readJson(req, limit) {
  let text = "";
  for await (const chunk of req.setEncoding("utf8")) {
    text += chunk;
    if (text.length > limit) throw new Error("too long");
  }
  return JSON.parse(text);
}
