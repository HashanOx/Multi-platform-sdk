import * as text from "./text.js";
export interface DefineUser {
    id: string;
    name: string;
}
export interface DefineContext {
    platform: string;
    text: string;
    args: string[];
    named: Record<string, unknown>;
    user: DefineUser;
    reply: (msg: unknown, opts?: unknown) => Promise<unknown>;
    raw?: unknown;
}
export interface DefineInput {
    name?: string | string[];
    names?: string | string[];
    command?: string | string[];
    description?: string;
    help?: string | string[];
    tags?: string | string[];
    category?: string | string[];
    use?: string;
    filePath?: string;
    file?: string;
    options?: unknown[];
    cooldown?: number;
    run?: (ctx: DefineContext) => unknown | Promise<unknown>;
}
export interface PluginHandler {
    run: (...args: unknown[]) => unknown;
    [key: string]: unknown;
}
export interface DefinedPlugin {
    names: string[];
    name: string;
    command: string[];
    description: string;
    help: string[];
    tags: string | string[];
    category: string | string[];
    use: string;
    filePath: string;
    file: string;
    options: unknown[];
    cooldown: number;
    run: (ctx: DefineContext) => unknown | Promise<unknown>;
    whatsapp: PluginHandler;
    telegram: PluginHandler;
    discord: PluginHandler;
    wa: PluginHandler;
    tg: PluginHandler;
    dc: PluginHandler;
    text: typeof text;
}
export declare function define(m?: DefineInput): DefinedPlugin;
export interface BotHost {
    settings?: Record<string, any>;
    config?: unknown;
    db?: () => any;
    fmt?: {
        texted?: (...a: any[]) => any;
        status?: (...a: any[]) => any;
    };
    loadBuilders?: () => Record<string, any>;
    logError?: (...a: any[]) => void;
}
export interface BotDefineOption {
    name: string;
    type?: number;
    desc?: string;
    description?: string;
    required?: boolean;
    choices?: unknown;
    min_value?: number;
    max_value?: number;
    options?: BotDefineOption[];
}
export interface BotDefineInput {
    usage?: string | string[];
    name?: string | string[];
    names?: string | string[];
    command?: string | string[];
    help?: string;
    desc?: string;
    category?: string;
    options?: BotDefineOption[];
    owner?: boolean;
    rowner?: boolean;
    premium?: boolean;
    group?: boolean;
    admin?: boolean;
    private?: boolean;
    botAdmin?: boolean;
    reg?: boolean;
    limit?: boolean | number;
    cooldown?: number;
    example?: string;
    use?: string;
    wait?: boolean;
    hidden?: boolean;
    run?: (...args: any[]) => unknown;
    async?: (...args: any[]) => unknown;
    defaultMemberPermissions?: unknown;
    [key: string]: unknown;
}
export declare function defineBot(m?: BotDefineInput, host?: BotHost): Record<string, any>;
