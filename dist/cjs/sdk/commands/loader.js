"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CommandLoader = void 0;
exports.createCommandLoader = createCommandLoader;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const loader_js_1 = require("../loader.js");
const registry_js_1 = require("./registry.js");
const define_js_1 = require("./define.js");
const DEFAULT_EXTENSIONS = [".js", ".cjs"];
const DEFAULT_MAX_FILE_SIZE = 2 * 1024 * 1024;
const DEFAULT_WATCH_DEBOUNCE_MS = 60;
function isTempFile(name) {
    return name.startsWith(".") || name.startsWith("#") || name.endsWith("~") || name.endsWith(".swp");
}
class CommandLoader {
    dir;
    registry;
    watch;
    compat;
    defaultCategory;
    extensions;
    maxFileSize;
    watchDebounceMs;
    onLoad;
    onError;
    watcher = null;
    watchTimers = new Map();
    loaded = new Map();
    constructor(opts = {}) {
        this.dir = node_path_1.default.resolve(opts.dir || node_path_1.default.join(process.cwd(), "commands"));
        this.registry = opts.registry || new registry_js_1.CommandRegistry();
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
    getRegistry() {
        return this.registry;
    }
    getDir() {
        return this.dir;
    }
    /** Snapshot of the files currently loaded from disk. */
    listLoaded() {
        return [...this.loaded.entries()].map(([file, entry]) => ({
            file,
            category: entry.category,
            count: entry.count,
            names: [...entry.names]
        }));
    }
    /** Change the directory commands are loaded from (unloads the old ones). */
    setDir(dir) {
        for (const file of [...this.loaded.keys()])
            this.unloadFile(file);
        this.dir = node_path_1.default.resolve(dir);
        if (this.watcher) {
            this.stopWatch();
            if (this.watch)
                this.startWatch();
        }
    }
    /** Reload everything from disk, replacing already-loaded categories. */
    reload() {
        const files = this.listFiles();
        const present = new Set(files);
        for (const file of [...this.loaded.keys()]) {
            if (!present.has(file))
                this.unloadFile(file);
        }
        for (const file of files) {
            if (this.loaded.has(file))
                this.reloadFile(file);
            else
                this.safeLoadFile(file);
        }
        if (this.watch && !this.watcher)
            this.startWatch();
        return this.totals();
    }
    load() {
        const files = this.listFiles();
        const present = new Set(files);
        for (const file of [...this.loaded.keys()]) {
            if (!present.has(file))
                this.unloadFile(file);
        }
        for (const file of files) {
            if (this.loaded.has(file))
                continue;
            this.safeLoadFile(file);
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
    isAllowedFile(file) {
        const name = node_path_1.default.basename(file);
        if (isTempFile(name))
            return false;
        return this.extensions.includes(node_path_1.default.extname(name).toLowerCase());
    }
    listFiles() {
        let names;
        try {
            names = node_fs_1.default.readdirSync(this.dir);
        }
        catch {
            return [];
        }
        return names
            .filter((name) => this.isAllowedFile(name))
            .sort()
            .map((name) => node_path_1.default.join(this.dir, name));
    }
    checkFile(file) {
        const lstat = node_fs_1.default.lstatSync(file);
        if (lstat.isSymbolicLink()) {
            const realDir = node_fs_1.default.realpathSync(this.dir);
            const realFile = node_fs_1.default.realpathSync(file);
            const rel = node_path_1.default.relative(realDir, realFile);
            if (rel.startsWith("..") || node_path_1.default.isAbsolute(rel)) {
                throw new Error("Plugin symlink points outside the plugins directory");
            }
        }
        const stat = node_fs_1.default.statSync(file);
        if (!stat.isFile())
            throw new Error("Plugin path is not a regular file");
        if (this.maxFileSize > 0 && stat.size > this.maxFileSize) {
            throw new Error(`File is too large (${stat.size} bytes, limit ${this.maxFileSize})`);
        }
    }
    validateCommand(command, file, index) {
        if (!command || typeof command !== "object" || Array.isArray(command)) {
            throw new Error(`Command #${index + 1} is not an object (${node_path_1.default.basename(file)})`);
        }
        const cmd = command;
        if (typeof cmd.name !== "string" || !cmd.name.trim()) {
            throw new Error(`Command #${index + 1} is missing a name (${node_path_1.default.basename(file)})`);
        }
        if (/\s/.test(cmd.name) || cmd.name.length > 64) {
            throw new Error(`Invalid command name "${cmd.name}" (${node_path_1.default.basename(file)})`);
        }
        if (typeof cmd.execute !== "function") {
            throw new Error(`Command "${cmd.name}" is missing an execute function`);
        }
        if (cmd.aliases !== undefined &&
            (!Array.isArray(cmd.aliases) || cmd.aliases.some((alias) => typeof alias !== "string"))) {
            throw new Error(`Command "${cmd.name}" has invalid aliases`);
        }
        return cmd;
    }
    readExport(file) {
        this.checkFile(file);
        const raw = (0, loader_js_1.freshRequire)(file);
        let mod = raw;
        if (mod && typeof mod === "object" && !Array.isArray(mod) && "default" in mod) {
            const others = Object.keys(mod).filter((key) => key !== "default" && key !== "__esModule");
            if (!others.length)
                mod = mod.default;
        }
        const base = node_path_1.default.basename(file, node_path_1.default.extname(file));
        if (Array.isArray(mod)) {
            const commands = mod.map((command, index) => this.validateCommand(command, file, index));
            return { category: this.defaultCategory || base, commands, isCategory: false };
        }
        const exp = mod && typeof mod === "object" ? mod : null;
        if (!exp)
            throw new Error("Invalid command export (expected an object or array)");
        // Category file: `{ category, description?, commands: [...] }` (category optional).
        if (Array.isArray(exp.commands) && typeof exp.execute !== "function" && typeof exp.run !== "function") {
            const category = typeof exp.category === "string" && exp.category.trim()
                ? exp.category.trim()
                : this.defaultCategory || base;
            const commands = exp.commands.map((command, index) => this.validateCommand(command, file, index));
            return {
                category,
                ...(typeof exp.description === "string" ? { description: exp.description } : {}),
                commands,
                isCategory: true
            };
        }
        if (this.compat) {
            const converted = (0, define_js_1.commandFromExport)(exp, base);
            if (converted) {
                const category = this.defaultCategory && (!converted.category || converted.category === "misc")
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
    reportError(file, error) {
        try {
            this.onError?.(file, error instanceof Error ? error : new Error(String(error)));
        }
        catch { }
    }
    safeLoadFile(file) {
        try {
            return this.loadFile(file);
        }
        catch (error) {
            this.reportError(file, error);
            return null;
        }
    }
    loadFile(file) {
        let parsed;
        try {
            parsed = this.readExport(file);
        }
        catch (error) {
            this.reportError(file, error);
            return null;
        }
        try {
            return this.registerParsed(file, parsed);
        }
        catch (error) {
            this.reportError(file, error);
            return null;
        }
    }
    /**
     * Register a parsed file atomically: if any command throws (duplicate alias,
     * invalid definition, ...), every command added by this file is removed
     * again so a bad plugin can never leave a half-loaded category behind.
     */
    registerParsed(file, parsed) {
        const before = new Set(this.registry.listCommands().map((c) => String(c.name).toLowerCase()));
        try {
            if (parsed.isCategory) {
                this.registry.registerCategory({
                    category: parsed.category,
                    ...(parsed.description ? { description: parsed.description } : {}),
                    commands: parsed.commands
                });
            }
            else {
                for (const command of parsed.commands) {
                    if (this.registry.has(command.name))
                        continue;
                    this.registry.register(command, parsed.category);
                }
            }
        }
        catch (error) {
            for (const command of this.registry.listCommands()) {
                const key = String(command.name).toLowerCase();
                if (!before.has(key)) {
                    try {
                        this.registry.unregister(command.name);
                    }
                    catch { }
                }
            }
            throw error;
        }
        const names = [];
        for (const command of this.registry.listCommands()) {
            const key = String(command.name).toLowerCase();
            if (!before.has(key))
                names.push(String(command.name));
        }
        if (!names.length)
            return null;
        const commands = names
            .map((name) => this.registry.get(name))
            .filter((command) => !!command);
        const entry = {
            category: parsed.category,
            ...(parsed.description ? { description: parsed.description } : {}),
            count: commands.length,
            names: commands.map((command) => String(command.name)),
            commands
        };
        this.loaded.set(file, entry);
        try {
            this.onLoad?.(entry.category, entry.count);
        }
        catch { }
        return { category: entry.category, count: entry.count };
    }
    /**
     * Reload one file without losing a working plugin: the new export is parsed
     * and validated before the old commands are removed, and the previous
     * commands are restored if registering the new ones fails.
     */
    reloadFile(file) {
        const previous = this.loaded.get(file);
        if (!previous) {
            this.safeLoadFile(file);
            return;
        }
        let parsed;
        try {
            parsed = this.readExport(file);
        }
        catch (error) {
            this.reportError(file, error);
            return;
        }
        this.unloadFile(file);
        try {
            this.registerParsed(file, parsed);
        }
        catch (error) {
            this.reportError(file, error);
            this.restoreEntry(file, previous);
        }
    }
    restoreEntry(file, entry) {
        const names = [];
        for (const command of entry.commands) {
            if (this.registry.has(command.name))
                continue;
            try {
                this.registry.register(command, entry.category);
                names.push(String(command.name));
            }
            catch { }
        }
        if (names.length) {
            this.loaded.set(file, {
                ...entry,
                count: names.length,
                names
            });
        }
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
    scheduleWatch(file, action) {
        if (!this.isAllowedFile(file))
            return;
        const pending = this.watchTimers.get(file);
        if (pending)
            clearTimeout(pending.timer);
        const timer = setTimeout(() => {
            this.watchTimers.delete(file);
            try {
                if (action === "load")
                    this.safeLoadFile(file);
                else if (action === "reload")
                    this.reloadFile(file);
                else
                    this.unloadFile(file);
            }
            catch (error) {
                this.reportError(file, error);
            }
        }, this.watchDebounceMs);
        if (typeof timer.unref === "function")
            timer.unref();
        this.watchTimers.set(file, { timer, action });
    }
    startWatch() {
        try {
            const chokidar = (0, loader_js_1.need)("chokidar");
            this.watcher = chokidar.watch(this.dir, {
                ignoreInitial: true,
                ignorePermissionErrors: true,
                awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 20 }
            });
            this.watcher.on("add", (f) => this.scheduleWatch(f, "load"));
            this.watcher.on("change", (f) => this.scheduleWatch(f, "reload"));
            this.watcher.on("unlink", (f) => this.scheduleWatch(f, "unload"));
            this.watcher.on("error", (error) => this.reportError(this.dir, error));
            // Files created between the initial load() and chokidar becoming ready
            // can be swallowed by ignoreInitial, so sweep once when watching starts.
            this.watcher.on("ready", () => {
                try {
                    for (const file of this.listFiles()) {
                        if (!this.loaded.has(file))
                            this.safeLoadFile(file);
                    }
                }
                catch { }
            });
        }
        catch {
            this.watcher = null;
        }
    }
    async loadAsync() {
        return this.load();
    }
    stopWatch() {
        for (const pending of this.watchTimers.values())
            clearTimeout(pending.timer);
        this.watchTimers.clear();
        try {
            this.watcher?.close();
        }
        catch { }
        this.watcher = null;
    }
}
exports.CommandLoader = CommandLoader;
function createCommandLoader(opts = {}) {
    return new CommandLoader(opts);
}
