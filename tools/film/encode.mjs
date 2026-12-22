// Makes the files from the pictures the browser gave. Each picture is shown at the time it was taken: nothing is cut, sped up or mended.
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The picture that was on the screen at each tick of an even clock.
export function evenly(frames, fps) {
  const [{ at: from }] = frames, ticks = Math.floor(((frames.at(-1).at - from) / 1000) * fps) + 1;
  let i = 0;
  return Array.from({ length: ticks }, (_, n) => {
    while (i + 1 < frames.length && frames[i + 1].at <= from + (n * 1000) / fps) i++;
    return frames[i];
  });
}

// frames.json holds [{ at, from, size }], and frames.mjpeg the pictures one after the other.
export function readFrames(dir) {
  const all = readFileSync(join(dir, "frames.mjpeg"));
  return JSON.parse(readFileSync(join(dir, "frames.json"), "utf8")).map(({ at, from, size }) => ({ at, jpeg: all.subarray(from, from + size) }));
}
export function writeFrames(dir, frames) {
  let from = 0;
  const index = frames.map(({ at, jpeg }) => { const row = { at, from, size: jpeg.length }; from += jpeg.length; return row; });
  writeFileSync(join(dir, "frames.mjpeg"), Buffer.concat(frames.map(({ jpeg }) => jpeg)));
  writeFileSync(join(dir, "frames.json"), JSON.stringify(index));
}

// H.264 that plays in web pages and chats. Needs an ffmpeg with libx264; FFMPEG names another one than that in the path.
export async function writeMp4(dir, { fps = 30, quality = 20 } = {}) {
  const pictures = evenly(readFrames(dir), fps), file = join(dir, "film.mp4");
  const run = spawn(process.env.FFMPEG ?? "ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(fps), "-i", "-", "-an",
    "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "slow", "-crf", String(quality), "-profile:v", "high",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-movflags", "+faststart", file], { stdio: ["pipe", "inherit", "inherit"] });
  const done = new Promise((resolve, reject) => { run.on("error", reject); run.on("close", (code) => (code ? reject(new Error(`ffmpeg ended with ${code}`)) : resolve())); });
  run.stdin.on("error", () => {}); // `done` says why.
  for (const { jpeg } of pictures) if (!run.stdin.write(jpeg)) await Promise.race([new Promise((r) => run.stdin.once("drain", r)), done]);
  run.stdin.end();
  await done;
  return file;
}

const chunk = (name, body) => {
  const head = Buffer.alloc(8);
  head.write(name, 0, "latin1");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body, Buffer.alloc(body.length % 2)]);
};
const int24 = (n) => Buffer.from([n & 255, (n >> 8) & 255, (n >> 16) & 255]);

// An animated WebP from still ones: https://developers.google.com/speed/webp/docs/riff_container
export function joinWebp(stills, { width, height, fps }) {
  const size = [int24(width - 1), int24(height - 1)];
  const moving = stills.map((still) => {
    const at = still.indexOf("VP8 ", 12, "latin1");
    if (at < 0) throw new Error("not a plain WebP picture");
    const picture = still.subarray(at, at + 8 + still.readUInt32LE(at + 4) + (still.readUInt32LE(at + 4) % 2));
    return chunk("ANMF", Buffer.concat([int24(0), int24(0), ...size, int24(Math.round(1000 / fps)), Buffer.from([2]), picture]));
  });
  const body = Buffer.concat([Buffer.from("WEBP"), chunk("VP8X", Buffer.concat([Buffer.from([2, 0, 0, 0]), ...size])), chunk("ANIM", Buffer.alloc(6)), ...moving]);
  return chunk("RIFF", body);
}

// The small one, for a README. A blank page of the browser makes the stills.
export async function writeWebp(dir, page, { fps = 8, width = 640, height = 360, quality = 0.55 } = {}) {
  const stills = [];
  for (const { jpeg } of evenly(readFrames(dir), fps)) {
    stills.push(Buffer.from(await page.evaluate(async ({ jpeg, width, height, quality }) => {
      const picture = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${jpeg}`)).blob(), { resizeWidth: width, resizeHeight: height, resizeQuality: "high" });
      const canvas = Object.assign(document.createElement("canvas"), { width, height });
      canvas.getContext("2d", { alpha: false }).drawImage(picture, 0, 0);
      return canvas.toDataURL("image/webp", quality).split(",")[1];
    }, { jpeg: jpeg.toString("base64"), width, height, quality }), "base64"));
  }
  const file = join(dir, "film.webp");
  writeFileSync(file, joinWebp(stills, { width, height, fps }));
  return file;
}
