import fs from "node:fs";
import path from "node:path";
import { freshRequire } from "../loader.js";
import type { CommandCategory, CommandDefinition } from "./types.js";
import { CommandRegistry } from "./registry.js";

export interface CommandLoaderOptions {
  dir?: string;
  registry?: CommandRegistry;
  watch?: boolean;
  onLoad?: (category: string, count: number) => void;
  onError?: (file: string, error: Error) => void;
}

export class CommandLoader {
  private dir: string;
  private registry: CommandRegistry;
  private watch: boolean;
  private onLoad?: (category: string, count: number) => void;
  private onError?: (file: string, error: Error) => void;
  private watcher: any = null;
  private loaded = new Map<string, number>();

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

  load(): { categories: number; commands: number } {
    let categories = 0;
    let commands = 0;
    let files: string[] = [];
    try {
      files = fs.readdirSync(this.dir).filter((f) => f.endsWith(".js")).map((f) => path.join(this.dir, f));
    } catch {
      return { categories: 0, commands: 0 };
    }

    for (const file of files) {
      try {
        const mod = freshRequire(file) as CommandCategory | { default: CommandCategory };
        const cat = ((mod as { default?: CommandCategory }).default || mod) as CommandCategory;
        if (!cat || !cat.category || !Array.isArray(cat.commands)) {
          this.onError?.(file, new Error("Invalid category export"));
          continue;
        }
        this.registry.registerCategory(cat);
        this.loaded.set(file, cat.commands.length);
        categories += 1;
        commands += cat.commands.length;
        this.onLoad?.(cat.category, cat.commands.length);
      } catch (e: any) {
        this.onError?.(file, e instanceof Error ? e : new Error(String(e)));
      }
    }

    if (this.watch && !this.watcher) {
      try {
        const chokidar = require("chokidar");
        this.watcher = chokidar.watch(this.dir, { ignoreInitial: true });
        this.watcher.on("add", (f: string) => {
          if (f.endsWith(".js")) this.loadFile(f);
        });
        this.watcher.on("change", (f: string) => {
          if (f.endsWith(".js")) this.reloadFile(f);
        });
        this.watcher.on("unlink", (f: string) => this.unloadFile(f));
      } catch {}
    }

    return { categories, commands };
  }

  private loadFile(file: string): { category: string; count: number } | null {
    try {
      const mod = freshRequire(file) as CommandCategory | { default: CommandCategory };
      const cat = ((mod as { default?: CommandCategory }).default || mod) as CommandCategory;
      if (!cat || !cat.category || !Array.isArray(cat.commands)) return null;
      this.registry.registerCategory(cat);
      this.loaded.set(file, cat.commands.length);
      this.onLoad?.(cat.category, cat.commands.length);
      return { category: cat.category, count: cat.commands.length };
    } catch (e: any) {
      this.onError?.(file, e instanceof Error ? e : new Error(String(e)));
      return null;
    }
  }

  private reloadFile(file: string): void {
    try {
      this.unloadFile(file);
    } catch {}
    this.loadFile(file);
  }

  private unloadFile(file: string): void {
    const count = this.loaded.get(file);
    if (count === undefined) return;
    this.loaded.delete(file);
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
