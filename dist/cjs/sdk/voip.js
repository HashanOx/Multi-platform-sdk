"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.VoiceCall = exports.ENGINE_FILE = exports.DEFAULT_ENGINE = exports.RESOLUTIONS = void 0;
exports.callFor = callFor;
const node_url_1 = require("node:url");
exports.RESOLUTIONS = ["240p", "360p", "480p", "720p", "1080p"];
exports.DEFAULT_ENGINE = null;
exports.ENGINE_FILE = exports.DEFAULT_ENGINE;
function env(name, fallback) {
    return process.env[name] || fallback;
}
const cache = new Map();
function enginePath(opts) {
    return (opts && opts.engineFile) || env("VOIP_ENGINE", exports.DEFAULT_ENGINE || undefined);
}
const dynamicImport = Function("url", "return import(url)");
function loadEngine(file) {
    if (!file)
        throw new Error("VOIP engine is not configured (set opts.engineFile / VOIP_ENGINE)");
    if (!cache.has(file)) {
        const p = dynamicImport((0, node_url_1.pathToFileURL)(file).href).then((m) => m.default || m.Voip || m);
        cache.set(file, p);
        p.catch(() => {
            if (cache.get(file) === p)
                cache.delete(file);
        });
    }
    return cache.get(file);
}
class VoiceCall {
    conn;
    opts;
    engineInstance = null;
    activeCall = null;
    callPending = false;
    constructor(conn, opts = {}) {
        this.conn = conn;
        this.opts = opts || {};
    }
    async getEngine() {
        if (!this.engineInstance) {
            const Voip = await loadEngine(enginePath(this.opts));
            this.engineInstance = new Voip(this.conn, {
                ffprobePath: this.opts.ffprobePath || env("VOIP_FFPROBE", "ffprobe"),
                voipLogLevel: this.opts.voipLogLevel || env("VOIP_LOG", "warn"),
                tmpDir: this.opts.tmpDir || env("VOIP_TMPDIR", undefined)
            });
        }
        return this.engineInstance;
    }
    async call(number, media, resolution, options = {}) {
        if (this.activeCall || this.callPending)
            throw new Error("A call is already in progress, end it first.");
        const target = String(number === undefined || number === null ? "" : number).replace(/\D/g, "");
        if (!target)
            throw new Error("Invalid phone number.");
        this.callPending = true;
        try {
            const engine = await this.getEngine();
            const res = typeof resolution === "string" && exports.RESOLUTIONS.includes(resolution.toLowerCase())
                ? resolution.toLowerCase()
                : resolution;
            const call = await engine.call(target, media === undefined ? "silence" : media, res, options || {});
            this.activeCall = call;
            const clear = () => {
                if (this.activeCall === call)
                    this.activeCall = null;
            };
            if (call && typeof call.once === "function") {
                call.once("ended", clear);
                call.once("error", clear);
            }
            return call;
        }
        finally {
            this.callPending = false;
        }
    }
    async end(force) {
        if (!this.engineInstance && !this.activeCall)
            return;
        try {
            const engine = await this.getEngine();
            await engine.end(force === true);
        }
        finally {
            this.activeCall = null;
        }
    }
    get active() {
        return this.activeCall;
    }
}
exports.VoiceCall = VoiceCall;
const instances = new WeakMap();
function callFor(conn, opts = {}) {
    let inst = instances.get(conn);
    if (!inst) {
        inst = new VoiceCall(conn, opts);
        instances.set(conn, inst);
    }
    return inst;
}
