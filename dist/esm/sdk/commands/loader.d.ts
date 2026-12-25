import { CommandRegistry } from "./registry.js";
export interface CommandLoaderOptions {
    dir?: string;
    registry?: CommandRegistry;
    watch?: boolean;
    /** Also accept v1 plugin-style files (define/defineBot/plain plugin shape). Default true. */
    compat?: boolean;
    onLoad?: (category: string, count: number) => void;
    onError?: (file: string, error: Error) => void;
}
export declare class CommandLoader {
    private dir;
    private registry;
    private watch;
    private compat;
    private onLoad?;
    private onError?;
    private watcher;
    private loaded;
    constructor(opts?: CommandLoaderOptions);
    getRegistry(): CommandRegistry;
    getDir(): string;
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
    private readExport;
    private loadFile;
    private reloadFile;
    private unloadFile;
    private startWatch;
    loadAsync(): Promise<{
        categories: number;
        commands: number;
    }>;
    stopWatch(): void;
}
export declare function createCommandLoader(opts?: CommandLoaderOptions): CommandLoader;
