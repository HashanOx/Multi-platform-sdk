import fs from "node:fs";
import path from "node:path";

export interface BotConfig {
  pairing_number: string;
  pairing_code: string;
  telegram_token: string;
  discord_token: string;
  prefix: string;
}

export const DEFAULTS: BotConfig = {
  pairing_number: "",
  pairing_code: "",
  telegram_token: "",
  discord_token: "",
  prefix: "."
};

function findConfigFiles(): string[] {
  const files: string[] = [path.join(process.cwd(), "config.json")];
  // Walk up from the module directory (dist/cjs/sdk → project root).
  let dir = process.cwd();
  try {
    if (typeof __dirname === "string" && __dirname) dir = __dirname;
  } catch {}
  for (let i = 0; i < 8; i++) {
    const parent = path.dirname(dir);
    if (!parent || parent === dir) break;
    // Only treat a directory with package.json as a project root.
    try {
      if (fs.existsSync(path.join(parent, "package.json"))) files.push(path.join(parent, "config.json"));
    } catch {}
    dir = parent;
  }
  return [...new Set(files)];
}

export function loadConfig(): BotConfig {
  const cfg: BotConfig = { ...DEFAULTS };
  const files = findConfigFiles();
  for (const f of files) {
    try {
      const local = JSON.parse(fs.readFileSync(f, "utf8")) as Partial<BotConfig>;
      for (const k of Object.keys(DEFAULTS) as (keyof BotConfig)[]) {
        if (local[k] !== undefined && local[k] !== "") cfg[k] = local[k] as string;
      }
      break;
    } catch {}
  }
  return cfg;
}
