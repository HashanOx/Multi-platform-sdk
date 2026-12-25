"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.fileTypeFromBuffer = fileTypeFromBuffer;
const loader_js_1 = require("../loader.js");
/**
 * File type detection that works with both the ESM-only `file-type` v22 API
 * (`fileTypeFromBuffer`) and older CJS versions (`FileType.fromBuffer`).
 *
 * `file-type` v22 is ESM-only, so from the CJS build a native dynamic
 * `import()` is used (TypeScript would otherwise compile `import()` to
 * `require()`, which cannot load ESM on every Node version).
 */
const nativeImport = new Function("specifier", "return import(specifier)");
let modPromise = null;
function loadFileType() {
    if (!modPromise) {
        modPromise = nativeImport("file-type").catch(() => Promise.resolve((0, loader_js_1.need)("file-type")));
    }
    return modPromise;
}
/** Detect the file type of a buffer; returns `null` when unknown or unavailable. */
async function fileTypeFromBuffer(buf) {
    try {
        const mod = await loadFileType();
        const fn = mod?.fileTypeFromBuffer ||
            mod?.default?.fileTypeFromBuffer ||
            mod?.default?.fromBuffer ||
            mod?.fromBuffer;
        if (typeof fn !== "function")
            return null;
        return (await fn(buf)) || null;
    }
    catch {
        return null;
    }
}
