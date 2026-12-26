import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createRequire } from "node:module";
import {
  isReadableStream,
  saveStreamToFile,
  getSpawnEnv,
  runFfmpeg,
  runFfprobe,
  ffmpeg,
  toPTT,
  makeExif,
  addExif,
  sticker,
  resize
} from "../dist/cjs/sdk/common/converter.js";

const require = createRequire(import.meta.url);
const sharp = require("sharp");
const proxyMod = require("../dist/cjs/sdk/common/proxy.js");

const cleanup = [];
afterEach(async () => {
  while (cleanup.length) {
    try {
      await cleanup.pop()();
    } catch {}
  }
});

function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-conv-"));
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function tinyPng() {
  return sharp({ create: { width: 2, height: 2, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } })
    .png()
    .toBuffer();
}

describe("converter helpers", () => {
  it("detects readable streams", () => {
    assert.equal(isReadableStream(Readable.from(["x"])), true);
    assert.equal(isReadableStream({ pipe() {}, read() {}, on() {} }), true);
    assert.equal(isReadableStream(Buffer.from("x")), false);
    assert.equal(isReadableStream("text"), false);
    assert.equal(isReadableStream(null), false);
    assert.equal(isReadableStream({ pipe() {}, read() {} }), false);
  });

  it("saveStreamToFile writes stream contents and cleans up on error", async () => {
    const dir = tmpDir();
    const file = path.join(dir, "out.bin");
    await saveStreamToFile(Readable.from([Buffer.from("hello "), Buffer.from("world")]), file);
    assert.equal(fs.readFileSync(file, "utf8"), "hello world");

    const broken = path.join(dir, "broken.bin");
    const failing = new Readable({
      read() {
        this.destroy(new Error("stream boom"));
      }
    });
    await assert.rejects(saveStreamToFile(failing, broken), /stream boom/);
    assert.equal(fs.existsSync(broken), false);
  });

  it("returns a spawn environment copy with PATH", () => {
    const env = getSpawnEnv();
    assert.equal(typeof env.PATH, "string");
    assert.notEqual(env, process.env);
  });

  it("blocks null bytes and URL arguments before spawning ffmpeg", async () => {
    await assert.rejects(runFfmpeg(["-y", "bad\0arg"]), /null byte blocked/);
    await assert.rejects(runFfmpeg(["-i", "https://evil.test/x.mp4"]), /URL argument blocked/);
    await assert.rejects(runFfprobe(["-i", "http://evil.test/x"]), /URL argument blocked/);
  });

  it("rejects invalid ffmpeg input types", async () => {
    await assert.rejects(ffmpeg("not a buffer", [], "txt", "out"), /input must be Buffer or Readable Stream/);
  });

  it("fails cleanly when ffmpeg cannot process input", async () => {
    // Either ffmpeg is missing (spawn ENOENT) or it rejects the junk input;
    // both must reject and leave no temp files behind.
    await assert.rejects(ffmpeg(Buffer.from("not media"), ["-vn"], "bin", "out"));
    await assert.rejects(toPTT(Buffer.from("not audio"), "ogg"));
    await assert.rejects(sticker(Buffer.from("not an image")));
    // GIF header takes the animated branch (ffprobe duration + palette filter).
    await assert.rejects(sticker(Buffer.from("GIF89a-not-really-a-gif")));
  });

  it("builds sticker exif metadata", () => {
    const exif = makeExif("MyPack", "Me", ["😀"], { extraKey: 1 });
    assert.equal(exif.subarray(0, 2).toString(), "II");
    const size = exif.readUIntLE(14, 4);
    const json = JSON.parse(exif.subarray(22, 22 + size).toString("utf8"));
    assert.equal(json["sticker-pack-name"], "MyPack");
    assert.equal(json["sticker-pack-publisher"], "Me");
    assert.deepEqual(json.emojis, ["😀"]);
    assert.equal(json.extraKey, 1);

    const defaults = makeExif();
    const defSize = defaults.readUIntLE(14, 4);
    const defJson = JSON.parse(defaults.subarray(22, 22 + defSize).toString("utf8"));
    assert.equal(defJson["sticker-pack-name"], "Sticker");
    assert.equal(defJson["sticker-pack-publisher"], "Bot");
  });

  it("adds exif to a real webp and rejects invalid input", async () => {
    const webp = await sharp(await tinyPng())
      .webp()
      .toBuffer();
    const out = await addExif(webp, "Pack", "Author");
    assert.ok(Buffer.isBuffer(out));
    assert.equal(out.subarray(0, 4).toString(), "RIFF");
    assert.ok(out.includes(Buffer.from("sticker-pack-name")));
    await assert.rejects(addExif(Buffer.from("not webp")));
  });

  it("resizes buffers and files with sharp", async () => {
    const dir = tmpDir();
    const png = await tinyPng();
    const resized = await resize(png, 4, 3);
    assert.ok(Buffer.isBuffer(resized));
    const meta = await sharp(resized).metadata();
    assert.equal(meta.format, "jpeg");
    assert.equal(meta.width, 4);
    assert.equal(meta.height, 3);

    const file = path.join(dir, "in.png");
    fs.writeFileSync(file, png);
    const fromFile = await resize(file);
    assert.ok(fromFile && (await sharp(fromFile).metadata()).width === 300);

    assert.equal(await resize(path.join(dir, "missing.png")), null);
    assert.equal(await resize(Buffer.from("not an image")), null);
  });

  it("resize fetches http URLs through proxyFetch and honors proxy option", async () => {
    const png = await tinyPng();
    const original = proxyMod.proxyFetch;
    const calls = [];
    proxyMod.proxyFetch = async (url, opts) => {
      calls.push({ url, opts });
      if (url.includes("missing")) return { ok: false, arrayBuffer: async () => Buffer.alloc(0) };
      return { ok: true, arrayBuffer: async () => png };
    };
    cleanup.push(() => {
      proxyMod.proxyFetch = original;
    });

    const out = await resize("https://cdn.test/pic.png", 2, 2, { proxy: "http://127.0.0.1:8080" });
    assert.ok(out && Buffer.isBuffer(out));
    assert.equal(calls[0].url, "https://cdn.test/pic.png");
    assert.deepEqual(calls[0].opts, { proxy: "http://127.0.0.1:8080" });
    assert.equal(await resize("https://cdn.test/missing.png"), null);
  });
});
