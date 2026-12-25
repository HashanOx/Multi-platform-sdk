"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULTS = void 0;
exports.loadConfig = loadConfig;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
exports.DEFAULTS = {
    pairing_number: "",
    pairing_code: "",
    telegram_token: "",
    discord_token: "",
    prefix: "."
};
function findConfigFiles() {
    const files = [node_path_1.default.join(process.cwd(), "config.json")];
    // Walk up from the module directory (dist/cjs/sdk → project root).
    let dir = process.cwd();
    try {
        if (typeof __dirname === "string" && __dirname)
            dir = __dirname;
    }
    catch { }
    for (let i = 0; i < 8; i++) {
        const parent = node_path_1.default.dirname(dir);
        if (!parent || parent === dir)
            break;
        // Only treat a directory with package.json as a project root.
        try {
            if (node_fs_1.default.existsSync(node_path_1.default.join(parent, "package.json")))
                files.push(node_path_1.default.join(parent, "config.json"));
        }
        catch { }
        dir = parent;
    }
    return [...new Set(files)];
}
function loadConfig() {
    const cfg = { ...exports.DEFAULTS };
    const files = findConfigFiles();
    for (const f of files) {
        try {
            const local = JSON.parse(node_fs_1.default.readFileSync(f, "utf8"));
            for (const k of Object.keys(exports.DEFAULTS)) {
                if (local[k] !== undefined && local[k] !== "")
                    cfg[k] = local[k];
            }
            break;
        }
        catch { }
    }
    return cfg;
}
