import Connection from "../lib/connection.js";
import { Platform } from "./platform-class.js";
export interface RuntimeOptions {
    platforms?: string;
    platform?: string;
    whatsapp?: Record<string, unknown>;
    telegramToken?: string;
    telegram_token?: string;
    discordToken?: string;
    discord_token?: string;
    databaseUrl?: string | null;
    databaseName?: string;
    saveInterval?: number;
    ramLimit?: number;
    onEvent?: (platform: string, evt: string, data: unknown) => void;
    onMemoryLimit?: (rss: number) => void;
}
export interface Runtime {
    database: {
        fetch: () => Promise<any>;
        save: (data: any) => Promise<unknown>;
    };
    data: Record<string, unknown> | null;
    whatsapp: InstanceType<typeof Connection> | null;
    telegram: Platform | null;
    discord: Platform | null;
    timers: ReturnType<typeof setInterval>[];
    start: () => Promise<Runtime>;
    stop: () => Promise<void>;
}
export declare function createRuntime(opts?: RuntimeOptions): Runtime;
