import fs from "node:fs";
import path from "node:path";
import { freshRequire, need } from "../loader.js";
import type { CommandDefinition } from "./types.js";
import { CommandRegistry } from "./registry.js";
import { commandFromExport } from "./define.js";

export interface CommandLoaderOptions {
  dir?: string;
  registry?: CommandRegistry;
  watch?: boolean;
  /** Also accept v1 plugin-style files (define/defineBot/plain plugin shape). Default true. */
  compat?: boolean;
  /** File extensions to load (default: `[".js", ".cjs"]`). */
  extensions?: string[];
  /** Maximum size of a single command/plugin file in bytes (default: 2 MiB, 0 disables). */
  maxFileSize?: number;
  /** Category used when a file does not declare one. */
  defaultCategory?: string;
  /** Debounce window for watcher events in milliseconds (default 60). */
  watchDebounceMs?: number;
  onLoad?: (category: string, count: number) => void;
  onError?: (file: string, error: Error) => void;
}

interface LoadedEntry {
  category: string;
  description?: string;
  count: number;
  names: string[];
  commands: CommandDefinition[];
}

interface ParsedFile {
  category: string;
  description?: string;
  commands: CommandDefinition[];
  isCategory: boolean;
}

export interface LoadedFileInfo {
  file: string;
  category: string;
  count: number;
  names: string[];
}

const DEFAULT_EXTENSIONS = [".js", ".cjs"];
const DEFAULT_MAX_FILE_SIZE = 2 * 1024 * 1024;
const DEFAULT_WATCH_DEBOUNCE_MS = 60;

function isTempFile(name: string): boolean {
  return name.startsWith(".") || name.startsWith("#") || name.endsWith("~") || name.endsWith(".swp");
}

export class CommandLoader {
  private dir: string;
  private registry: CommandRegistry;
  private watch: boolean;
  private compat: boolean;
  private defaultCategory?: string;
  private extensions: string[];
  private maxFileSize: number;
  private watchDebounceMs: number;
  private onLoad?: (category: string, count: number) => void;
  private onError?: (file: string, error: Error) => void;
  private watcher: any = null;
  private watchTimers = new Map<string, { timer: ReturnType<typeof setTimeout>; action: string }>();
  private loaded = new Map<string, LoadedEntry>();

  constructor(opts: CommandLoaderOptions = {}) {
    this.dir = path.resolve(opts.dir || path.join(process.cwd(), "commands"));
    this.registry = opts.registry || new CommandRegistry();
    this.watch = !!opts.watch;
    this.compat = opts.compat !== false;
    this.defaultCategory = opts.defaultCategory;
    const extensions = Array.isArray(opts.extensions) ? opts.extensions : DEFAULT_EXTENSIONS;
    this.extensions = extensions
      .map((ext) => String(ext).toLowerCase())
      .map((ext) => (ext.startsWith(".") ? ext : "." + ext));
    const maxSize = Number(opts.maxFileSize);
    this.maxFileSize = Number.isFinite(maxSize) && maxSize >= 0 ? maxSize : DEFAULT_MAX_FILE_SIZE;
    const debounce = Number(opts.watchDebounceMs);
    this.watchDebounceMs =
      Number.isFinite(debounce) && debounce >= 0 ? debounce : DEFAULT_WATCH_DEBOUNCE_MS;
    this.onLoad = opts.onLoad;
    this.onError = opts.onError;
  }

  /** The command registry this loader writes into. */
  getRegistry(): CommandRegistry {
    return this.registry;
  }

  /** Directory currently watched/loaded by this loader. */
  getDir(): string {
    return this.dir;
  }

  /** Snapshot of the files currently loaded from disk. */
  listLoaded(): LoadedFileInfo[] {
    return [...this.loaded.entries()].map(([file, entry]) => ({
      file,
      category: entry.category,
      count: entry.count,
      names: [...entry.names]
    }));
  }

  /** Change the directory commands are loaded from (unloads the old ones). */
  setDir(dir: string): void {
    for (const file of [...this.loaded.keys()]) this.unloadFile(file);
    this.dir = path.resolve(dir);
    if (this.watcher) {
      this.stopWatch();
      if (this.watch) this.startWatch();
    }
  }

  /** Reload all files from disk, replacing already-loaded commands. */
  reload(): { categories: number; commands: number } {
    const files = this.listFiles();
    const present = new Set(files);
    for (const file of [...this.loaded.keys()]) {
      if (!present.has(file)) this.unloadFile(file);
    }
    for (const file of files) {
      if (this.loaded.has(file)) this.reloadFile(file);
      else this.safeLoadFile(file);
    }
    if (this.watch && !this.watcher) this.startWatch();
    return this.totals();
  }

  /** Load new files from disk (existing commands are left untouched). */
  load(): { categories: number; commands: number } {
    const files = this.listFiles();
    const present = new Set(files);
    for (const file of [...this.loaded.keys()]) {
      if (!present.has(file)) this.unloadFile(file);
    }
    for (const file of files) {
      if (this.loaded.has(file)) continue;
      this.safeLoadFile(file);
    }
    if (this.watch && !this.watcher) this.startWatch();
    return this.totals();
  }

  private totals(): { categories: number; commands: number } {
    const cats = new Set<string>();
    let commands = 0;
    for (const entry of this.loaded.values()) {
      cats.add(entry.category);
      commands += entry.count;
    }
    return { categories: cats.size, commands };
  }

  private isAllowedFile(file: string): boolean {
    const name = path.basename(file);
    if (isTempFile(name)) return false;
    return this.extensions.includes(path.extname(name).toLowerCase());
  }

  private listFiles(): string[] {
    let names: string[];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return [];
    }
    return names
      .filter((name) => this.isAllowedFile(name))
      .sort()
      .map((name) => path.join(this.dir, name));
  }

  private checkFile(file: string): void {
    const lstat = fs.lstatSync(file);
    if (lstat.isSymbolicLink()) {
      const realDir = fs.realpathSync(this.dir);
      const realFile = fs.realpathSync(file);
      const rel = path.relative(realDir, realFile);
      if (rel.startsWith("..") || path.isAbsolute(rel)) {
        throw new Error("Plugin symlink points outside the plugins directory");
      }
    }
    const stat = fs.statSync(file);
    if (!stat.isFile()) throw new Error("Plugin path is not a regular file");
    if (this.maxFileSize > 0 && stat.size > this.maxFileSize) {
      throw new Error(`File is too large (${stat.size} bytes, limit ${this.maxFileSize})`);
    }
  }

  private validateCommand(command: unknown, file: string, index: number): CommandDefinition {
    if (!command || typeof command !== "object" || Array.isArray(command)) {
      throw new Error(`Command #${index + 1} is not an object (${path.basename(file)})`);
    }
    const cmd = command as CommandDefinition & Record<string, unknown>;
    if (typeof cmd.name !== "string" || !cmd.name.trim()) {
      throw new Error(`Command #${index + 1} is missing a name (${path.basename(file)})`);
    }
    if (/\s/.test(cmd.name) || cmd.name.length > 64) {
      throw new Error(`Invalid command name "${cmd.name}" (${path.basename(file)})`);
    }
    if (typeof cmd.execute !== "function") {
      throw new Error(`Command "${cmd.name}" is missing an execute function`);
    }
    if (
      cmd.aliases !== undefined &&
      (!Array.isArray(cmd.aliases) || cmd.aliases.some((alias) => typeof alias !== "string"))
    ) {
      throw new Error(`Command "${cmd.name}" has invalid aliases`);
    }
    return cmd;
  }

  private readExport(file: string): ParsedFile {
    this.checkFile(file);
    const raw = freshRequire(file) as any;
    let mod = raw;
    if (mod && typeof mod === "object" && !Array.isArray(mod) && "default" in mod) {
      const others = Object.keys(mod).filter((key) => key !== "default" && key !== "__esModule");
      if (!others.length) mod = mod.default;
    }
    const base = path.basename(file, path.extname(file));
    if (Array.isArray(mod)) {
      const commands = mod.map((command, index) => this.validateCommand(command, file, index));
      return { category: this.defaultCategory || base, commands, isCategory: false };
    }
    const exp = mod && typeof mod === "object" ? mod : null;
    if (!exp) throw new Error("Invalid command export (expected an object or array)");

    // Category file: `{ category, description?, commands: [...] }` (category optional).
    if (Array.isArray(exp.commands) && typeof exp.execute !== "function" && typeof exp.run !== "function") {
      const category =
        typeof exp.category === "string" && exp.category.trim()
          ? exp.category.trim()
          : this.defaultCategory || base;
      const commands = exp.commands.map((command: unknown, index: number) =>
        this.validateCommand(command, file, index)
      );
      return {
        category,
        ...(typeof exp.description === "string" ? { description: exp.description } : {}),
        commands,
        isCategory: true
      };
    }
    if (this.compat) {
      const converted = commandFromExport(exp, base);
      if (converted) {
        const category =
          this.defaultCategory && (!converted.category || converted.category === "misc")
            ? this.defaultCategory
            : converted.category;
        return {
          category,
          commands: [this.validateCommand(converted.command, file, 0)],
          isCategory: false
        };
      }
    }
    throw new Error("Invalid category or command export");
  }

  private reportError(file: string, error: unknown): void {
    try {
      this.onError?.(file, error instanceof Error ? error : new Error(String(error)));
    } catch {}
  }

  private safeLoadFile(file: string): { category: string; count: number } | null {
    try {
      return this.loadFile(file);
    } catch (error) {
      this.reportError(file, error);
      return null;
    }
  }

  private loadFile(file: string): { category: string; count: number } | null {
    let parsed: ParsedFile;
    try {
      parsed = this.readExport(file);
    } catch (error) {
      this.reportError(file, error);
      return null;
    }
    try {
      return this.registerParsed(file, parsed);
    } catch (error) {
      this.reportError(file, error);
      return null;
    }
  }

  /**
   * Register a parsed file atomically: if any command throws (duplicate alias,
   * invalid definition, ...), every command added by this file is removed
   * again so a bad plugin can never leave a half-loaded category behind.
   */
  private registerParsed(file: string, parsed: ParsedFile): { category: string; count: number } | null {
    const before = new Set(this.registry.listCommands().map((c) => String(c.name).toLowerCase()));
    try {
      if (parsed.isCategory) {
        this.registry.registerCategory({
          category: parsed.category,
          ...(parsed.description ? { description: parsed.description } : {}),
          commands: parsed.commands
        });
      } else {
        for (const command of parsed.commands) {
          if (this.registry.has(command.name)) continue;
          this.registry.register(command, parsed.category);
        }
      }
    } catch (error) {
      for (const command of this.registry.listCommands()) {
        const key = String(command.name).toLowerCase();
        if (!before.has(key)) {
          try {
            this.registry.unregister(command.name);
          } catch {}
        }
      }
      throw error;
    }

    const names: string[] = [];
    for (const command of this.registry.listCommands()) {
      const key = String(command.name).toLowerCase();
      if (!before.has(key)) names.push(String(command.name));
    }
    if (!names.length) return null;
    const commands = names
      .map((name) => this.registry.get(name))
      .filter((command): command is CommandDefinition => !!command);
    const entry: LoadedEntry = {
      category: parsed.category,
      ...(parsed.description ? { description: parsed.description } : {}),
      count: commands.length,
      names: commands.map((command) => String(command.name)),
      commands
    };
    this.loaded.set(file, entry);
    try {
      this.onLoad?.(entry.category, entry.count);
    } catch {}
    return { category: entry.category, count: entry.count };
  }

  /**
   * Reload one file without losing a working plugin: the new export is parsed
   * and validated before the old commands are removed, and the previous
   * commands are restored if registering the new ones fails.
   */
  private reloadFile(file: string): void {
    const previous = this.loaded.get(file);
    if (!previous) {
      this.safeLoadFile(file);
      return;
    }
    let parsed: ParsedFile;
    try {
      parsed = this.readExport(file);
    } catch (error) {
      this.reportError(file, error);
      return;
    }
    this.unloadFile(file);
    try {
      this.registerParsed(file, parsed);
    } catch (error) {
      this.reportError(file, error);
      this.restoreEntry(file, previous);
    }
  }

  private restoreEntry(file: string, entry: LoadedEntry): void {
    const names: string[] = [];
    for (const command of entry.commands) {
      if (this.registry.has(command.name)) continue;
      try {
        this.registry.register(command, entry.category);
        names.push(String(command.name));
      } catch {}
    }
    if (names.length) {
      this.loaded.set(file, {
        ...entry,
        count: names.length,
        names
      });
    }
  }

  private unloadFile(file: string): void {
    const entry = this.loaded.get(file);
    if (!entry) return;
    this.loaded.delete(file);
    // Remove only this file's commands so another file sharing the category survives.
    for (const name of entry.names) this.registry.unregister(name);
  }

  private scheduleWatch(file: string, action: "load" | "reload" | "unload"): void {
    if (!this.isAllowedFile(file)) return;
    const pending = this.watchTimers.get(file);
    if (pending) clearTimeout(pending.timer);
    // An atomic save can surface as unlink+add (or reload+add) within the
    // debounce window. The old commands are still registered, so the final
    // load must reload rather than plain-add and leave stale entries behind.
    const effective: "load" | "reload" | "unload" =
      action === "load" && pending && pending.action !== "load" ? "reload" : action;
    const timer = setTimeout(() => {
      this.watchTimers.delete(file);
      try {
        if (effective === "load") this.safeLoadFile(file);
        else if (effective === "reload") this.reloadFile(file);
        else this.unloadFile(file);
      } catch (error) {
        this.reportError(file, error);
      }
    }, this.watchDebounceMs);
    if (typeof timer.unref === "function") timer.unref();
    this.watchTimers.set(file, { timer, action: effective });
  }

  private startWatch(): void {
    try {
      const chokidar = need("chokidar");
      this.watcher = chokidar.watch(this.dir, {
        ignoreInitial: true,
        ignorePermissionErrors: true,
        awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 20 }
      });
      this.watcher.on("add", (f: string) => this.scheduleWatch(f, "load"));
      this.watcher.on("change", (f: string) => this.scheduleWatch(f, "reload"));
      this.watcher.on("unlink", (f: string) => this.scheduleWatch(f, "unload"));
      this.watcher.on("error", (error: unknown) => this.reportError(this.dir, error));
      // Files created between the initial load() and chokidar becoming ready
      // can be swallowed by ignoreInitial, so sweep once when watching starts.
      this.watcher.on("ready", () => {
        try {
          for (const file of this.listFiles()) {
            if (!this.loaded.has(file)) this.safeLoadFile(file);
          }
        } catch {}
      });
    } catch (error) {
      this.watcher = null;
      this.reportError(this.dir, error);
    }
  }

  /** Async alias for `load()`. */
  async loadAsync(): Promise<{ categories: number; commands: number }> {
    return this.load();
  }

  /** Stop watching for file changes and clear pending debounce timers. */
  stopWatch(): void {
    for (const pending of this.watchTimers.values()) clearTimeout(pending.timer);
    this.watchTimers.clear();
    const watcher = this.watcher;
    this.watcher = null;
    try {
      const closing = watcher?.close?.();
      if (closing && typeof closing.catch === "function") closing.catch(() => {});
    } catch {}
  }
}

export function createCommandLoader(opts: CommandLoaderOptions = {}): CommandLoader {
  return new CommandLoader(opts);
}
