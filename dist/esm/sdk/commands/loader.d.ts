import { CommandRegistry } from "./registry.js";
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
export interface LoadedFileInfo {
    file: string;
    category: string;
    count: number;
    names: string[];
}
export declare class CommandLoader {
    private dir;
    private registry;
    private watch;
    private compat;
    private defaultCategory?;
    private extensions;
    private maxFileSize;
    private watchDebounceMs;
    private onLoad?;
    private onError?;
    private watcher;
    private watchTimers;
    private loaded;
    constructor(opts?: CommandLoaderOptions);
    getRegistry(): CommandRegistry;
    getDir(): string;
    /** Snapshot of the files currently loaded from disk. */
    listLoaded(): LoadedFileInfo[];
    /** Change the directory commands are loaded from (unloads the old ones). */
    setDir(dir: string): void;
    /** Reload everything from disk, replacing already-loaded categories. */
    reload(): {
        categories: number;
        commands: number;
    };
    load(): {
        categories: number;
        commands: number;
    };
    private totals;
    private isAllowedFile;
    private listFiles;
    private checkFile;
    private validateCommand;
    private readExport;
    private reportError;
    private safeLoadFile;
    private loadFile;
    /**
     * Register a parsed file atomically: if any command throws (duplicate alias,
     * invalid definition, ...), every command added by this file is removed
     * again so a bad plugin can never leave a half-loaded category behind.
     */
    private registerParsed;
    /**
     * Reload one file without losing a working plugin: the new export is parsed
     * and validated before the old commands are removed, and the previous
     * commands are restored if registering the new ones fails.
     */
    private reloadFile;
    private restoreEntry;
    private unloadFile;
    private scheduleWatch;
    private startWatch;
    loadAsync(): Promise<{
        categories: number;
        commands: number;
    }>;
    stopWatch(): void;
}
export declare function createCommandLoader(opts?: CommandLoaderOptions): CommandLoader;
