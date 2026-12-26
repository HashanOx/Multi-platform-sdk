import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { need } from "../loader.js";
import { proxyFetch } from "./proxy.js";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import webpmux from "node-webpmux";
const { Image } = webpmux;
import { Readable } from "node:stream";
function sharpLib() {
    return need("sharp");
}
const TMP_DIR = path.join(os.tmpdir(), "sdk");
const MAX_INPUT_SIZE = 50 * 1024 * 1024;
export function isReadableStream(obj) {
    return ((obj !== null &&
        typeof obj === "object" &&
        typeof obj.pipe === "function" &&
        typeof obj.read === "function" &&
        typeof obj.on === "function") ||
        obj instanceof Readable);
}
export function saveStreamToFile(stream, filePath) {
    return new Promise((resolve, reject) => {
        const ws = fs.createWriteStream(filePath);
        let settled = false;
        const fail = (err) => {
            if (settled)
                return;
            settled = true;
            try {
                stream.unpipe(ws);
            }
            catch { }
            try {
                ws.destroy();
            }
            catch { }
            fs.promises.unlink(filePath).catch(() => { });
            reject(err);
        };
        ws.on("finish", () => {
            if (settled)
                return;
            settled = true;
            resolve();
        });
        ws.on("error", fail);
        stream.on("error", fail);
        try {
            stream.pipe(ws);
        }
        catch (e) {
            fail(e);
        }
    });
}
export function getSpawnEnv() {
    const env = { ...process.env };
    if (process.platform === "linux" && env.HOME) {
        const localBin = path.join(env.HOME, ".local", "bin");
        const termuxBin = "/data/data/com.termux/files/usr/bin";
        env.PATH = `${termuxBin}:${localBin}:${env.PATH}`;
    }
    return env;
}
function validateFfmpegArgs(args) {
    // Arguments are passed to spawn() as an array (no shell), so filter syntax
    // such as "split[a][b];[a]palettegen" is safe. Reject NUL bytes and URL
    // arguments (SSRF guard: ffmpeg would fetch remote inputs/protocols).
    for (const arg of args) {
        const a = String(arg);
        if (a.includes("\0"))
            throw new Error("ffmpeg: null byte blocked in argument.");
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(a))
            throw new Error("ffmpeg: URL argument blocked.");
    }
}
export async function runFfmpeg(args) {
    validateFfmpegArgs(args);
    await new Promise((resolve, reject) => {
        const proc = spawn("ffmpeg", args, { env: getSpawnEnv() });
        let stderr = "";
        proc.stderr.on("data", (d) => {
            stderr += d.toString();
        });
        proc.on("error", reject);
        proc.on("close", (code) => {
            if (code === 0)
                resolve();
            else
                reject(new Error(stderr || `ffmpeg exited ${code}`));
        });
    });
}
export async function runFfprobe(args) {
    validateFfmpegArgs(args);
    return new Promise((resolve, reject) => {
        const proc = spawn("ffprobe", args, { env: getSpawnEnv() });
        let stdout = "";
        let stderr = "";
        proc.stdout.on("data", (d) => {
            stdout += d.toString();
        });
        proc.stderr.on("data", (d) => {
            stderr += d.toString();
        });
        proc.on("error", reject);
        proc.on("close", (code) => {
            if (code === 0)
                resolve(stdout);
            else
                reject(new Error(stderr || `ffprobe ${code}`));
        });
    });
}
export async function ffmpeg(bufferOrStream, args = [], ext = "", ext2 = "", opts = {}) {
    const isAudio = opts.isAudio || false;
    const tmpBase = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const tmp = path.join(TMP_DIR, `${tmpBase}.${ext || "bin"}`);
    const out = `${tmp}.${ext2 || "out"}`;
    let tmpCreated = false;
    let outCreated = false;
    try {
        await fs.promises.mkdir(TMP_DIR, { recursive: true });
        const isStream = isReadableStream(bufferOrStream);
        if (isStream) {
            await saveStreamToFile(bufferOrStream, tmp);
        }
        else {
            if (!Buffer.isBuffer(bufferOrStream))
                throw new Error("ffmpeg: input must be Buffer or Readable Stream");
            await fs.promises.writeFile(tmp, bufferOrStream);
        }
        tmpCreated = true;
        if (isAudio) {
            try {
                const stat = await fs.promises.stat(tmp);
                if (stat.size > MAX_INPUT_SIZE) {
                    const preOut = `${tmp}.pre.mp3`;
                    try {
                        await runFfmpeg(["-y", "-i", tmp, "-vn", "-c:a", "libmp3lame", "-b:a", "96k", preOut]);
                        await fs.promises.unlink(tmp).catch(() => { });
                        await fs.promises.rename(preOut, tmp).catch(async () => {
                            try {
                                await fs.promises.copyFile(preOut, tmp);
                                await fs.promises.unlink(preOut);
                            }
                            catch { }
                        });
                    }
                    catch {
                        await fs.promises.unlink(preOut).catch(() => { });
                    }
                }
            }
            catch { }
        }
        await runFfmpeg(["-y", "-i", tmp, ...args, out]);
        outCreated = true;
        await fs.promises.unlink(tmp).catch(() => { });
        tmpCreated = false;
        // Read the output once and delete it straight away: callers get a Buffer,
        // nothing is left in the temp dir, and no file descriptor leaks.
        const buf = await fs.promises.readFile(out);
        await fs.promises.unlink(out).catch(() => { });
        outCreated = false;
        return {
            data: buf,
            filename: out,
            buffer: buf,
            async toBuffer() {
                return buf;
            },
            async clear() {
                await fs.promises.unlink(out).catch(() => { });
            }
        };
    }
    catch (e) {
        if (tmpCreated)
            await fs.promises.unlink(tmp).catch(() => { });
        if (outCreated)
            await fs.promises.unlink(out).catch(() => { });
        try {
            await fs.promises.unlink(out).catch(() => { });
        }
        catch { }
        throw e;
    }
}
export function toPTT(buffer, ext) {
    return ffmpeg(buffer, ["-vn", "-c:a", "libopus", "-b:a", "128k", "-vbr", "on"], ext, "ogg", {
        isAudio: true
    });
}
export function toAudio(buffer, ext) {
    return ffmpeg(buffer, ["-vn", "-c:a", "libopus", "-b:a", "128k", "-vbr", "on", "-compression_level", "10"], ext, "opus", { isAudio: true });
}
export function toVideo(buffer, ext) {
    return ffmpeg(buffer, ["-c:v", "libx264", "-c:a", "aac", "-ab", "128k", "-ar", "44100", "-crf", "32", "-preset", "slow"], ext, "mp4");
}
export function makeExif(packname, author, categories = [""], extra = {}) {
    const json = {
        "sticker-pack-id": "sdk",
        "sticker-pack-name": packname || "Sticker",
        "sticker-pack-publisher": author || "Bot",
        emojis: categories ? categories : [""],
        ...extra
    };
    const jsonBuffer = Buffer.from(JSON.stringify(json), "utf8");
    const exifAttr = Buffer.from([73, 73, 42, 0, 8, 0, 0, 0, 1, 0, 65, 87, 7, 0, 0, 0, 0, 0, 22, 0, 0, 0]);
    const exif = Buffer.concat([exifAttr, jsonBuffer]);
    exif.writeUIntLE(jsonBuffer.length, 14, 4);
    return exif;
}
export async function addExif(webpBuffer, packname, author, categories = [""], extra = {}) {
    const img = new Image();
    await img.load(webpBuffer);
    img.exif = makeExif(packname, author, categories, extra);
    return (await img.save(null));
}
async function getMediaDuration(buffer, ext) {
    const tmpFile = path.join(TMP_DIR, `_dur_${Date.now()}_${crypto.randomBytes(3).toString("hex")}.${ext}`);
    try {
        await fs.promises.mkdir(TMP_DIR, { recursive: true });
        await fs.promises.writeFile(tmpFile, buffer);
    }
    catch {
        return 6;
    }
    try {
        const out = await runFfprobe([
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "csv=p=0",
            tmpFile
        ]);
        try {
            await fs.promises.unlink(tmpFile);
        }
        catch { }
        const dur = parseFloat(String(out).trim());
        return isNaN(dur) ? 6 : Math.min(dur, 6);
    }
    catch {
        try {
            await fs.promises.unlink(tmpFile);
        }
        catch { }
        return 6;
    }
}
export async function sticker(buffer, options = {}) {
    const { packname = "Sticker", author = "Bot" } = options;
    const isGif = buffer[0] === 71 && buffer[1] === 73 && buffer[2] === 70;
    const isMp4 = buffer.includes(Buffer.from("ftypmp4")) || buffer.includes(Buffer.from("ftypisom"));
    const isAnimated = isGif || isMp4;
    await fs.promises.mkdir(TMP_DIR, { recursive: true });
    const ts = `${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const tmpInBase = path.join(TMP_DIR, `stk_${ts}`);
    const tmpOut = path.join(TMP_DIR, `stk_${ts}.webp`);
    let ext = "png";
    if (isAnimated)
        ext = isGif ? "gif" : "mp4";
    else if (buffer[0] === 255 && buffer[1] === 216)
        ext = "jpg";
    else if (buffer[0] === 137 && buffer[1] === 80)
        ext = "png";
    const inputFile = `${tmpInBase}.${ext}`;
    await fs.promises.writeFile(inputFile, buffer);
    let args;
    if (isAnimated) {
        const duration = await getMediaDuration(buffer, ext);
        args = [
            "-y",
            "-i",
            inputFile,
            "-vcodec",
            "libwebp",
            "-vf",
            "scale=512:512:force_original_aspect_ratio=decrease,fps=15,pad=512:512:-1:-1:color=0x00000000,split[a][b];[a]palettegen=reserve_transparent=on:transparency_color=000000[p];[b][p]paletteuse",
            "-loop",
            "0",
            "-t",
            String(Math.min(duration, 6)),
            "-preset",
            "default",
            "-an",
            "-pix_fmt",
            "yuva420p",
            tmpOut
        ];
    }
    else {
        args = [
            "-y",
            "-i",
            inputFile,
            "-vcodec",
            "libwebp",
            "-vf",
            "scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:-1:-1:color=0x00000000,split[a][b];[a]palettegen=reserve_transparent=on:transparency_color=000000[p];[b][p]paletteuse",
            "-lossless",
            "0",
            "-compression_level",
            "6",
            "-quality",
            "80",
            "-loop",
            "0",
            "-an",
            "-pix_fmt",
            "yuva420p",
            tmpOut
        ];
    }
    try {
        await runFfmpeg(args);
    }
    catch (e) {
        await fs.promises.unlink(inputFile).catch(() => { });
        await fs.promises.unlink(tmpOut).catch(() => { });
        throw e;
    }
    await fs.promises.unlink(inputFile).catch(() => { });
    let webpBuf;
    try {
        webpBuf = await fs.promises.readFile(tmpOut);
    }
    catch (e) {
        await fs.promises.unlink(tmpOut).catch(() => { });
        throw e;
    }
    await fs.promises.unlink(tmpOut).catch(() => { });
    try {
        return await addExif(webpBuf, packname, author);
    }
    catch {
        return webpBuf;
    }
}
export async function resize(input, width, height, opts = {}) {
    try {
        const w = width || 300;
        const h = height || 300;
        let data;
        if (Buffer.isBuffer(input)) {
            data = input;
        }
        else if (/^https?:\/\//.test(String(input))) {
            const res = await proxyFetch(String(input), opts.proxy ? { proxy: opts.proxy } : {});
            if (!res.ok)
                return null;
            data = Buffer.from(await res.arrayBuffer());
        }
        else if (typeof input === "string" && fs.existsSync(input)) {
            data = fs.readFileSync(input);
        }
        else {
            return null;
        }
        return await sharpLib()(data).resize(w, h, { fit: "fill" }).jpeg().toBuffer();
    }
    catch {
        return null;
    }
}
