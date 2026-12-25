import fs from "node:fs";
import path from "node:path";
export const DEFAULTS = {
    pairing_number: "",
    pairing_code: "",
    telegram_token: "",
    discord_token: "",
    prefix: "."
};
function findConfigFiles() {
    const files = [path.join(process.cwd(), "config.json")];
    // Walk up from the module directory (dist/cjs/sdk → project root).
    let dir = process.cwd();
    try {
        if (typeof __dirname === "string" && __dirname)
            dir = __dirname;
    }
    catch { }
    for (let i = 0; i < 8; i++) {
        const parent = path.dirname(dir);
        if (!parent || parent === dir)
            break;
        // Only treat a directory with package.json as a project root.
        try {
            if (fs.existsSync(path.join(parent, "package.json")))
                files.push(path.join(parent, "config.json"));
        }
        catch { }
        dir = parent;
    }
    return [...new Set(files)];
}
export function loadConfig() {
    const cfg = { ...DEFAULTS };
    const files = findConfigFiles();
    for (const f of files) {
        try {
            const local = JSON.parse(fs.readFileSync(f, "utf8"));
            for (const k of Object.keys(DEFAULTS)) {
                if (local[k] !== undefined && local[k] !== "")
                    cfg[k] = local[k];
            }
            break;
        }
        catch { }
    }
    return cfg;
}
