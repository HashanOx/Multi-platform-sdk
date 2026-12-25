import { createRequire } from "node:module";
import path from "node:path";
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
        bases.push(path.join(moduleDir(), "package.json"));
    }
    catch { }
    try {
        bases.push(path.join(process.cwd(), "package.json"));
    }
    catch { }
    try {
        if (process.argv[1])
            bases.push(path.join(path.dirname(process.argv[1]), "package.json"));
    }
    catch { }
    for (const base of bases) {
        try {
            return createRequire(base);
        }
        catch { }
    }
    return createRequire(path.join(process.cwd(), "package.json"));
}
export function need(name) {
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
export async function needAsync(name) {
    try {
        return need(name);
    }
    catch {
        const importer = Function("n", "return import(n)");
        return importer(name);
    }
}
const reqChain = requireChain();
export function freshRequire(file) {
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
        const local = createRequire(file);
        return local(file);
    }
}
export function chainRequire() {
    return reqChain;
}
/** Require a module relative to the SDK's compiled `sdk/` directory (lazy feature facades). */
export function localRequire(rel) {
    const target = path.resolve(moduleDir(), rel);
    try {
        return need(target);
    }
    catch (e) {
        if (!/Cannot find module/.test(String(e?.message || e)))
            throw e;
        return reqChain(target);
    }
}
