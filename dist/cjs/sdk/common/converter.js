"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.isReadableStream = isReadableStream;
exports.saveStreamToFile = saveStreamToFile;
exports.getSpawnEnv = getSpawnEnv;
exports.runFfmpeg = runFfmpeg;
exports.runFfprobe = runFfprobe;
exports.ffmpeg = ffmpeg;
exports.toPTT = toPTT;
exports.toAudio = toAudio;
exports.toVideo = toVideo;
exports.makeExif = makeExif;
exports.addExif = addExif;
exports.sticker = sticker;
exports.resize = resize;
const node_fs_1 = __importDefault(require("node:fs"));
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
const loader_js_1 = require("../loader.js");
const proxy_js_1 = require("./proxy.js");
const node_child_process_1 = require("node:child_process");
const node_crypto_1 = __importDefault(require("node:crypto"));
const node_webpmux_1 = __importDefault(require("node-webpmux"));
const { Image } = node_webpmux_1.default;
const node_stream_1 = require("node:stream");
function sharpLib() {
    return (0, loader_js_1.need)("sharp");
}
const TMP_DIR = node_path_1.default.join(node_os_1.default.tmpdir(), "sdk");
const MAX_INPUT_SIZE = 50 * 1024 * 1024;
function isReadableStream(obj) {
    return ((obj !== null &&
        typeof obj === "object" &&
        typeof obj.pipe === "function" &&
        typeof obj.read === "function" &&
        typeof obj.on === "function") ||
        obj instanceof node_stream_1.Readable);
}
function saveStreamToFile(stream, filePath) {
    return new Promise((resolve, reject) => {
        const ws = node_fs_1.default.createWriteStream(filePath);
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
            node_fs_1.default.promises.unlink(filePath).catch(() => { });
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
function getSpawnEnv() {
    const env = { ...process.env };
    if (process.platform === "linux" && env.HOME) {
        const localBin = node_path_1.default.join(env.HOME, ".local", "bin");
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
async function runFfmpeg(args) {
    validateFfmpegArgs(args);
    await new Promise((resolve, reject) => {
        const proc = (0, node_child_process_1.spawn)("ffmpeg", args, { env: getSpawnEnv() });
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
async function runFfprobe(args) {
    validateFfmpegArgs(args);
    return new Promise((resolve, reject) => {
        const proc = (0, node_child_process_1.spawn)("ffprobe", args, { env: getSpawnEnv() });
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
async function ffmpeg(bufferOrStream, args = [], ext = "", ext2 = "", opts = {}) {
    const isAudio = opts.isAudio || false;
    const tmpBase = `${Date.now()}_${node_crypto_1.default.randomBytes(4).toString("hex")}`;
    const tmp = node_path_1.default.join(TMP_DIR, `${tmpBase}.${ext || "bin"}`);
    const out = `${tmp}.${ext2 || "out"}`;
    let tmpCreated = false;
    let outCreated = false;
    try {
        await node_fs_1.default.promises.mkdir(TMP_DIR, { recursive: true });
        const isStream = isReadableStream(bufferOrStream);
        if (isStream) {
            await saveStreamToFile(bufferOrStream, tmp);
        }
        else {
            if (!Buffer.isBuffer(bufferOrStream))
                throw new Error("ffmpeg: input must be Buffer or Readable Stream");
            await node_fs_1.default.promises.writeFile(tmp, bufferOrStream);
        }
        tmpCreated = true;
        if (isAudio) {
            try {
                const stat = await node_fs_1.default.promises.stat(tmp);
                if (stat.size > MAX_INPUT_SIZE) {
                    const preOut = `${tmp}.pre.mp3`;
                    try {
                        await runFfmpeg(["-y", "-i", tmp, "-vn", "-c:a", "libmp3lame", "-b:a", "96k", preOut]);
                        await node_fs_1.default.promises.unlink(tmp).catch(() => { });
                        await node_fs_1.default.promises.rename(preOut, tmp).catch(async () => {
                            try {
                                await node_fs_1.default.promises.copyFile(preOut, tmp);
                                await node_fs_1.default.promises.unlink(preOut);
                            }
                            catch { }
                        });
                    }
                    catch {
                        await node_fs_1.default.promises.unlink(preOut).catch(() => { });
                    }
                }
            }
            catch { }
        }
        await runFfmpeg(["-y", "-i", tmp, ...args, out]);
        outCreated = true;
        await node_fs_1.default.promises.unlink(tmp).catch(() => { });
        tmpCreated = false;
        // Read the output once and delete it straight away: callers get a Buffer,
        // nothing is left in the temp dir, and no file descriptor leaks.
        const buf = await node_fs_1.default.promises.readFile(out);
        await node_fs_1.default.promises.unlink(out).catch(() => { });
        outCreated = false;
        return {
            data: buf,
            filename: out,
            buffer: buf,
            async toBuffer() {
                return buf;
            },
            async clear() {
                await node_fs_1.default.promises.unlink(out).catch(() => { });
            }
        };
    }
    catch (e) {
        if (tmpCreated)
            await node_fs_1.default.promises.unlink(tmp).catch(() => { });
        if (outCreated)
            await node_fs_1.default.promises.unlink(out).catch(() => { });
        try {
            await node_fs_1.default.promises.unlink(out).catch(() => { });
        }
        catch { }
        throw e;
    }
}
function toPTT(buffer, ext) {
    return ffmpeg(buffer, ["-vn", "-c:a", "libopus", "-b:a", "128k", "-vbr", "on"], ext, "ogg", {
        isAudio: true
    });
}
function toAudio(buffer, ext) {
    return ffmpeg(buffer, ["-vn", "-c:a", "libopus", "-b:a", "128k", "-vbr", "on", "-compression_level", "10"], ext, "opus", { isAudio: true });
}
function toVideo(buffer, ext) {
    return ffmpeg(buffer, ["-c:v", "libx264", "-c:a", "aac", "-ab", "128k", "-ar", "44100", "-crf", "32", "-preset", "slow"], ext, "mp4");
}
function makeExif(packname, author, categories = [""], extra = {}) {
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
async function addExif(webpBuffer, packname, author, categories = [""], extra = {}) {
    const img = new Image();
    await img.load(webpBuffer);
    img.exif = makeExif(packname, author, categories, extra);
    return (await img.save(null));
}
async function getMediaDuration(buffer, ext) {
    const tmpFile = node_path_1.default.join(TMP_DIR, `_dur_${Date.now()}_${node_crypto_1.default.randomBytes(3).toString("hex")}.${ext}`);
    try {
        await node_fs_1.default.promises.mkdir(TMP_DIR, { recursive: true });
        await node_fs_1.default.promises.writeFile(tmpFile, buffer);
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
            await node_fs_1.default.promises.unlink(tmpFile);
        }
        catch { }
        const dur = parseFloat(String(out).trim());
        return isNaN(dur) ? 6 : Math.min(dur, 6);
    }
    catch {
        try {
            await node_fs_1.default.promises.unlink(tmpFile);
        }
        catch { }
        return 6;
    }
}
async function sticker(buffer, options = {}) {
    const { packname = "Sticker", author = "Bot" } = options;
    const isGif = buffer[0] === 71 && buffer[1] === 73 && buffer[2] === 70;
    const isMp4 = buffer.includes(Buffer.from("ftypmp4")) || buffer.includes(Buffer.from("ftypisom"));
    const isAnimated = isGif || isMp4;
    await node_fs_1.default.promises.mkdir(TMP_DIR, { recursive: true });
    const ts = `${Date.now()}_${node_crypto_1.default.randomBytes(3).toString("hex")}`;
    const tmpInBase = node_path_1.default.join(TMP_DIR, `stk_${ts}`);
    const tmpOut = node_path_1.default.join(TMP_DIR, `stk_${ts}.webp`);
    let ext = "png";
    if (isAnimated)
        ext = isGif ? "gif" : "mp4";
    else if (buffer[0] === 255 && buffer[1] === 216)
        ext = "jpg";
    else if (buffer[0] === 137 && buffer[1] === 80)
        ext = "png";
    const inputFile = `${tmpInBase}.${ext}`;
    await node_fs_1.default.promises.writeFile(inputFile, buffer);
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
        await node_fs_1.default.promises.unlink(inputFile).catch(() => { });
        await node_fs_1.default.promises.unlink(tmpOut).catch(() => { });
        throw e;
    }
    await node_fs_1.default.promises.unlink(inputFile).catch(() => { });
    let webpBuf;
    try {
        webpBuf = await node_fs_1.default.promises.readFile(tmpOut);
    }
    catch (e) {
        await node_fs_1.default.promises.unlink(tmpOut).catch(() => { });
        throw e;
    }
    await node_fs_1.default.promises.unlink(tmpOut).catch(() => { });
    try {
        return await addExif(webpBuf, packname, author);
    }
    catch {
        return webpBuf;
    }
}
async function resize(input, width, height, opts = {}) {
    try {
        const w = width || 300;
        const h = height || 300;
        let data;
        if (Buffer.isBuffer(input)) {
            data = input;
        }
        else if (/^https?:\/\//.test(String(input))) {
            const res = await (0, proxy_js_1.proxyFetch)(String(input), opts.proxy ? { proxy: opts.proxy } : {});
            if (!res.ok)
                return null;
            data = Buffer.from(await res.arrayBuffer());
        }
        else if (typeof input === "string" && node_fs_1.default.existsSync(input)) {
            data = node_fs_1.default.readFileSync(input);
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
