"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.need = need;
exports.needAsync = needAsync;
exports.freshRequire = freshRequire;
exports.chainRequire = chainRequire;
exports.localRequire = localRequire;
const node_module_1 = require("node:module");
const node_path_1 = __importDefault(require("node:path"));
let cached = null;
function moduleDir() {
    try {
        if (typeof __dirname === "string" && __dirname)
            return __dirname;
    }
    catch { }
    try {
        // ESM build: recover this file's path from the stack so dependencies
        // resolve from the SDK's own node_modules, not the caller's cwd.
        const stack = new Error().stack || "";
        const m = stack.match(/(?:file:\/\/)?([^\s()]+?)[\\/]sdk[\\/]loader\.[cm]?js/);
        if (m && m[1]) {
            const base = m[1].replace(/^file:\/\//, "");
            return base.replace(/\\/g, "/").replace(/\/$/, "") + "/sdk";
        }
    }
    catch { }
    return process.cwd();
}
function requireChain() {
    // Prefer the SDK's own install location so dependencies resolve no matter
    // what directory the bot process was started from.
    const bases = [];
    try {
        bases.push(node_path_1.default.join(moduleDir(), "package.json"));
    }
    catch { }
    try {
        bases.push(node_path_1.default.join(process.cwd(), "package.json"));
    }
    catch { }
    try {
        if (process.argv[1])
            bases.push(node_path_1.default.join(node_path_1.default.dirname(process.argv[1]), "package.json"));
    }
    catch { }
    for (const base of bases) {
        try {
            return (0, node_module_1.createRequire)(base);
        }
        catch { }
    }
    return (0, node_module_1.createRequire)(node_path_1.default.join(process.cwd(), "package.json"));
}
function need(name) {
    const g = globalThis;
    if (typeof g.require === "function") {
        try {
            return g.require(name);
        }
        catch (e) {
            if (!/Cannot find module/.test(String(e?.message || e)))
                throw e;
        }
    }
    if (!cached)
        cached = requireChain();
    return cached(name);
}
async function needAsync(name) {
    try {
        return need(name);
    }
    catch {
        const importer = Function("n", "return import(n)");
        return importer(name);
    }
}
const reqChain = requireChain();
function freshRequire(file) {
    const g = globalThis;
    if (typeof g.require === "function") {
        const r = g.require;
        try {
            delete r.cache[r.resolve(file)];
        }
        catch { }
        return r(file);
    }
    // ESM host: use the shared require chain and clear its cache entry so
    // edited files are really reloaded.
    try {
        const resolved = reqChain.resolve ? reqChain.resolve(file) : file;
        try {
            if (reqChain.cache)
                delete reqChain.cache[resolved];
        }
        catch { }
        return reqChain(resolved);
    }
    catch {
        const local = (0, node_module_1.createRequire)(file);
        return local(file);
    }
}
function chainRequire() {
    return reqChain;
}
/** Require a module relative to the SDK's compiled `sdk/` directory (lazy feature facades). */
function localRequire(rel) {
    const target = node_path_1.default.resolve(moduleDir(), rel);
    try {
        return need(target);
    }
    catch (e) {
        if (!/Cannot find module/.test(String(e?.message || e)))
            throw e;
        return reqChain(target);
    }
}
