export interface PlatformPlugin {
    run?: (...args: any[]) => unknown;
    names?: string[];
    command?: string | string[];
    name?: string;
    description?: string;
    [key: string]: unknown;
}
export interface BotPlugin {
    whatsapp?: PlatformPlugin;
    telegram?: PlatformPlugin;
    discord?: PlatformPlugin;
    wa?: PlatformPlugin;
    tg?: PlatformPlugin;
    dc?: PlatformPlugin;
    run?: (...args: any[]) => unknown;
    description?: string;
    [key: string]: unknown;
}
export declare function loadPlugins(dir: string): BotPlugin[];
export declare function namesOf(pl: PlatformPlugin): string[];
export interface PairingOptions {
    state?: boolean;
    number?: string;
    code?: string;
}
export interface PlatformOptions {
    platform?: string;
    plugins_dir?: string;
    session_dir?: string;
    online?: boolean;
    presence?: boolean | Record<string, unknown>;
    pairing?: PairingOptions;
    token?: string;
    telegram_token?: string;
    discord_token?: string;
    discord_guild_id?: string | string[];
    [key: string]: unknown;
}
export interface ResolvedPlatformOptions {
    platform: string;
    plugins_dir: string;
    session_dir: string;
    online: boolean;
    presence: boolean | Record<string, unknown>;
    pairing: PairingOptions;
    token: string;
    telegram_token: string;
    discord_token: string;
    discord_guild_id?: string | string[];
}
export interface PlatformStartResult {
    whatsapp?: unknown;
    telegram?: unknown;
    discord?: unknown;
    wa?: unknown;
    tg?: unknown;
    dc?: unknown;
}
export declare class Platform {
    opts: ResolvedPlatformOptions;
    extra: Record<string, any>;
    events: Record<string, ((data: any) => void)[]>;
    client: any;
    plugins: BotPlugin[];
    private shutdownBots;
    constructor(opts?: PlatformOptions, extra?: Record<string, any>);
    private translatedEvents;
    private attachStoredToClient;
    on(evt: string, fn: (data: any) => void): this;
    off(evt: string, fn: (data: any) => void): this;
    emit(evt: string, data: unknown): void;
    private registerShutdown;
    stop(): Promise<void>;
    loadPlugins(): BotPlugin[];
    start(): Promise<unknown>;
    startWhatsapp(): Promise<unknown>;
    rejectCall(callId: string, callFrom: string): Promise<unknown>;
    watchCalls(fn: (call: any) => void): void;
    watchPoll(fn: (key: any, tally: unknown, updates: unknown[]) => void): void;
    getCachedMessage(key: any): unknown;
    startTelegram(): Promise<unknown>;
    startTg(): Promise<unknown>;
    startDiscord(): Promise<unknown>;
    startDc(): Promise<unknown>;
    startWa(): Promise<unknown>;
}
