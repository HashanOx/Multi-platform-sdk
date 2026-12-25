import fs from "node:fs";
import path from "node:path";
import { freshRequire, need } from "../loader.js";
import type { CommandCategory, CommandDefinition } from "./types.js";
import { CommandRegistry } from "./registry.js";

export interface CommandLoaderOptions {
  dir?: string;
  registry?: CommandRegistry;
  watch?: boolean;
  onLoad?: (category: string, count: number) => void;
  onError?: (file: string, error: Error) => void;
}

interface LoadedEntry {
  category: string;
  count: number;
  names: string[];
}

export class CommandLoader {
  private dir: string;
  private registry: CommandRegistry;
  private watch: boolean;
  private onLoad?: (category: string, count: number) => void;
  private onError?: (file: string, error: Error) => void;
  private watcher: any = null;
  private loaded = new Map<string, LoadedEntry>();

  constructor(opts: CommandLoaderOptions = {}) {
    this.dir = path.resolve(opts.dir || path.join(process.cwd(), "commands"));
    this.registry = opts.registry || new CommandRegistry();
    this.watch = !!opts.watch;
    this.onLoad = opts.onLoad;
    this.onError = opts.onError;
  }

  getRegistry(): CommandRegistry {
    return this.registry;
  }

  getDir(): string {
    return this.dir;
  }

  /** Change the directory commands are loaded from (unloads the old ones). */
  setDir(dir: string): void {
    for (const file of [...this.loaded.keys()]) this.unloadFile(file);
    this.dir = path.resolve(dir);
  }

  /** Reload everything from disk, replacing already-loaded categories. */
  reload(): { categories: number; commands: number } {
    for (const file of [...this.loaded.keys()]) this.unloadFile(file);
    return this.load();
  }

  load(): { categories: number; commands: number } {
    let files: string[] = [];
    try {
      files = fs
        .readdirSync(this.dir)
        .filter((f) => f.endsWith(".js"))
        .sort()
        .map((f) => path.join(this.dir, f));
    } catch {
      return { categories: 0, commands: 0 };
    }

    for (const file of files) {
      if (this.loaded.has(file)) continue;
      this.loadFile(file);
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

  private readCategory(file: string): CommandCategory | null {
    try {
      const mod = freshRequire(file) as CommandCategory | { default: CommandCategory };
      const cat = ((mod as { default?: CommandCategory }).default || mod) as CommandCategory;
      if (!cat || !cat.category || !Array.isArray(cat.commands)) {
        this.onError?.(file, new Error("Invalid category export"));
        return null;
      }
      return cat;
    } catch (e: any) {
      this.onError?.(file, e instanceof Error ? e : new Error(String(e)));
      return null;
    }
  }

  private loadFile(file: string): { category: string; count: number } | null {
    const cat = this.readCategory(file);
    if (!cat) return null;
    this.registry.registerCategory(cat);
    const names = cat.commands.map((c) => String(c.name));
    this.loaded.set(file, { category: cat.category, count: names.length, names });
    this.onLoad?.(cat.category, cat.commands.length);
    return { category: cat.category, count: cat.commands.length };
  }

  private reloadFile(file: string): void {
    this.unloadFile(file);
    this.loadFile(file);
  }

  private unloadFile(file: string): void {
    const entry = this.loaded.get(file);
    if (!entry) return;
    this.loaded.delete(file);
    // Remove only this file's commands so another file sharing the category survives.
    for (const name of entry.names) this.registry.unregister(name);
  }

  private startWatch(): void {
    try {
      const chokidar = need("chokidar");
      this.watcher = chokidar.watch(this.dir, { ignoreInitial: true });
      this.watcher.on("add", (f: string) => {
        if (f.endsWith(".js")) this.loadFile(f);
      });
      this.watcher.on("change", (f: string) => {
        if (f.endsWith(".js")) this.reloadFile(f);
      });
      this.watcher.on("unlink", (f: string) => this.unloadFile(f));
    } catch {
      this.watcher = null;
    }
  }

  async loadAsync(): Promise<{ categories: number; commands: number }> {
    return this.load();
  }

  stopWatch(): void {
    try {
      this.watcher?.close();
    } catch {}
    this.watcher = null;
  }
}

export function createCommandLoader(opts: CommandLoaderOptions = {}): CommandLoader {
  return new CommandLoader(opts);
}
