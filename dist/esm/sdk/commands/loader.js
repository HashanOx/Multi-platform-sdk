import fs from "node:fs";
import path from "node:path";
import { freshRequire, need } from "../loader.js";
import { CommandRegistry } from "./registry.js";
import { commandFromExport } from "./define.js";
export class CommandLoader {
    dir;
    registry;
    watch;
    compat;
    onLoad;
    onError;
    watcher = null;
    loaded = new Map();
    constructor(opts = {}) {
        this.dir = path.resolve(opts.dir || path.join(process.cwd(), "commands"));
        this.registry = opts.registry || new CommandRegistry();
        this.watch = !!opts.watch;
        this.compat = opts.compat !== false;
        this.onLoad = opts.onLoad;
        this.onError = opts.onError;
    }
    getRegistry() {
        return this.registry;
    }
    getDir() {
        return this.dir;
    }
    /** Change the directory commands are loaded from (unloads the old ones). */
    setDir(dir) {
        for (const file of [...this.loaded.keys()])
            this.unloadFile(file);
        this.dir = path.resolve(dir);
        if (this.watcher) {
            this.stopWatch();
            if (this.watch)
                this.startWatch();
        }
    }
    /** Reload everything from disk, replacing already-loaded categories. */
    reload() {
        for (const file of [...this.loaded.keys()])
            this.unloadFile(file);
        return this.load();
    }
    load() {
        let files;
        try {
            files = fs
                .readdirSync(this.dir)
                .filter((f) => f.endsWith(".js"))
                .sort()
                .map((f) => path.join(this.dir, f));
        }
        catch {
            return { categories: 0, commands: 0 };
        }
        for (const file of files) {
            if (this.loaded.has(file))
                continue;
            this.loadFile(file);
        }
        if (this.watch && !this.watcher)
            this.startWatch();
        return this.totals();
    }
    totals() {
        const cats = new Set();
        let commands = 0;
        for (const entry of this.loaded.values()) {
            cats.add(entry.category);
            commands += entry.count;
        }
        return { categories: cats.size, commands };
    }
    readExport(file) {
        try {
            const mod = freshRequire(file);
            if (Array.isArray(mod)) {
                return { category: path.basename(file, ".js"), commands: mod, isCategory: false };
            }
            const exp = mod && typeof mod === "object" ? mod : null;
            if (!exp) {
                this.onError?.(file, new Error("Invalid command export"));
                return null;
            }
            // Category file: `{ category, description?, commands: [...] }`
            if (typeof exp.category === "string" && Array.isArray(exp.commands)) {
                return {
                    category: exp.category,
                    description: exp.description,
                    commands: exp.commands,
                    isCategory: true
                };
            }
            if (this.compat) {
                const converted = commandFromExport(exp, path.basename(file, ".js"));
                if (converted) {
                    return {
                        category: converted.category,
                        commands: [converted.command],
                        isCategory: false
                    };
                }
            }
            this.onError?.(file, new Error("Invalid category or command export"));
            return null;
        }
        catch (e) {
            this.onError?.(file, e instanceof Error ? e : new Error(String(e)));
            return null;
        }
    }
    loadFile(file) {
        const parsed = this.readExport(file);
        if (!parsed)
            return null;
        let names;
        if (parsed.isCategory) {
            const before = new Set(this.registry.listCommands().map((c) => String(c.name).toLowerCase()));
            this.registry.registerCategory({
                category: parsed.category,
                ...(parsed.description ? { description: parsed.description } : {}),
                commands: parsed.commands
            });
            const added = new Set();
            names = [];
            for (const c of parsed.commands) {
                if (!c || !c.name)
                    continue;
                const key = String(c.name).toLowerCase();
                if (before.has(key) || added.has(key) || !this.registry.has(c.name))
                    continue;
                added.add(key);
                names.push(String(c.name));
            }
            if (!names.length)
                return null;
        }
        else {
            names = [];
            for (const command of parsed.commands) {
                if (!command || !command.name)
                    continue;
                if (this.registry.has(command.name))
                    continue;
                this.registry.register(command, parsed.category);
                names.push(String(command.name));
            }
            if (!names.length)
                return null;
        }
        this.loaded.set(file, { category: parsed.category, count: names.length, names });
        this.onLoad?.(parsed.category, names.length);
        return { category: parsed.category, count: names.length };
    }
    reloadFile(file) {
        this.unloadFile(file);
        this.loadFile(file);
    }
    unloadFile(file) {
        const entry = this.loaded.get(file);
        if (!entry)
            return;
        this.loaded.delete(file);
        // Remove only this file's commands so another file sharing the category survives.
        for (const name of entry.names)
            this.registry.unregister(name);
    }
    startWatch() {
        try {
            const chokidar = need("chokidar");
            this.watcher = chokidar.watch(this.dir, { ignoreInitial: true });
            this.watcher.on("add", (f) => {
                if (f.endsWith(".js"))
                    this.loadFile(f);
            });
            this.watcher.on("change", (f) => {
                if (f.endsWith(".js"))
                    this.reloadFile(f);
            });
            this.watcher.on("unlink", (f) => this.unloadFile(f));
        }
        catch {
            this.watcher = null;
        }
    }
    async loadAsync() {
        return this.load();
    }
    stopWatch() {
        try {
            this.watcher?.close();
        }
        catch { }
        this.watcher = null;
    }
}
export function createCommandLoader(opts = {}) {
    return new CommandLoader(opts);
}
