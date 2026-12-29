import { createRequire } from "node:module";
import path from "node:path";

type RequireFn = { (name: string): any; resolve?: (p: string) => string; cache?: Record<string, unknown> };

let cached: RequireFn | null = null;

function moduleDir(): string {
  try {
    if (typeof __dirname === "string" && __dirname) return __dirname;
  } catch {}
  try {
    // ESM build: recover this file's path from the stack so dependencies
    // resolve from the SDK's own node_modules, not the caller's cwd.
    const stack = new Error().stack || "";
    const m = stack.match(/(?:file:\/\/)?([^\s()]+?)[\\/]sdk[\\/]loader\.[cm]?js/);
    if (m && m[1]) {
      const base = m[1].replace(/^file:\/\//, "");
      return base.replace(/\\/g, "/").replace(/\/$/, "") + "/sdk";
    }
  } catch {}
  return process.cwd();
}

function requireChain(): RequireFn {
  // Prefer the SDK's own install location so dependencies resolve no matter
  // what directory the bot process was started from.
  const bases: string[] = [];
  try {
    bases.push(path.join(moduleDir(), "package.json"));
  } catch {}
  try {
    bases.push(path.join(process.cwd(), "package.json"));
  } catch {}
  try {
    if (process.argv[1]) bases.push(path.join(path.dirname(process.argv[1]), "package.json"));
  } catch {}
  for (const base of bases) {
    try {
      return createRequire(base) as unknown as RequireFn;
    } catch {}
  }
  return createRequire(path.join(process.cwd(), "package.json")) as unknown as RequireFn;
}

export function need(name: string): any {
  const g = globalThis as Record<string, unknown>;
  if (typeof g.require === "function") {
    try {
      return (g.require as RequireFn)(name);
    } catch (e: any) {
      if (!/Cannot find module/.test(String(e?.message || e))) throw e;
    }
  }
  if (!cached) cached = requireChain();
  return cached(name);
}

export async function needAsync(name: string): Promise<any> {
  try {
    return need(name);
  } catch {
    const importer = Function("n", "return import(n)") as (n: string) => Promise<any>;
    return importer(name);
  }
}

const reqChain = requireChain();

export function freshRequire(file: string): any {
  const g = globalThis as Record<string, unknown>;
  if (typeof g.require === "function") {
    const r = g.require as RequireFn & { cache: Record<string, unknown>; resolve: (p: string) => string };
    try {
      delete r.cache[r.resolve(file)];
    } catch {}
    return r(file);
  }
  // ESM host: use the shared require chain and clear its cache entry so
  // edited files are really reloaded.
  let resolved: string;
  try {
    resolved = reqChain.resolve ? reqChain.resolve(file) : file;
  } catch {
    const local = createRequire(file);
    try {
      resolved = local.resolve ? local.resolve(file) : file;
      if (local.cache) delete local.cache[resolved];
    } catch {
      resolved = file;
    }
    return local(resolved);
  }
  try {
    if (reqChain.cache) delete reqChain.cache[resolved];
  } catch {}
  return reqChain(resolved);
}

export function chainRequire(): RequireFn {
  return reqChain as unknown as RequireFn;
}

/** Require a module relative to the SDK's compiled `sdk/` directory (lazy feature facades). */
export function localRequire(rel: string): any {
  const target = path.resolve(moduleDir(), rel);
  try {
    return need(target);
  } catch (e: any) {
    if (!/Cannot find module/.test(String(e?.message || e))) throw e;
    return reqChain(target);
  }
}
