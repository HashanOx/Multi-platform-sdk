export declare function icons(dir?: string | null): string | null;
export declare function engine(): any;
export declare function card(): any;
export declare function button(id: string, label: string, style?: unknown): any;
export declare function actionRow(buttons: unknown[]): any;
export declare function watch(msg: any, filter: (...args: any[]) => boolean, ms: number, onEnd?: any, extra?: any): Promise<any>;
export declare function clear(msg: any): void;
export declare function attach(name: string, dir?: string): {
    attachment: Buffer;
    name: string;
}[];
export declare function thumb(name: string, embed: any, dir?: string): {
    attachment: Buffer;
    name: string;
}[];
export declare function meter(cur: number, max: number, len: number): string;
export declare function clock(ms: number): string;
export declare function md(src: unknown): string;
export declare function chop(text: unknown, maxLength?: number): string[];
export declare function typing(target: any): Promise<unknown>;
export declare function thinking(interaction: any, ephemeral?: boolean): Promise<unknown>;
export declare function editReply(target: any, content: unknown): Promise<unknown>;
export declare function followUp(target: any, content: unknown): Promise<unknown>;
export declare function poll(question: any, answers: any, opts?: any): any;
export interface DiscordAttachment {
    url: string;
    contentType: string;
    name: string;
    size: number;
}
export interface DiscordMessage {
    platform: "discord";
    chatId: string;
    guildId: string;
    userId: string;
    username: string;
    text: string;
    messageId: string | null;
    referenceId: string | null;
    attachments: DiscordAttachment[];
    raw: unknown;
    reply: (content: unknown) => Promise<unknown>;
    react: (emoji: string) => Promise<unknown>;
    editReply: (content: unknown) => Promise<unknown>;
    followUp: (content: unknown) => Promise<unknown>;
    thread: (name: string, autoArchive?: number) => Promise<unknown>;
}
export interface DiscordUI {
    embed: () => any;
    btn: (id: string, label: string, style?: unknown) => any;
    row: (buttons: unknown[]) => any;
    collect: (msg: any, filter: (...args: any[]) => boolean, ms: number, onEnd?: any) => Promise<any>;
    strip: (msg: any) => void;
    file: (name: string) => {
        attachment: Buffer;
        name: string;
    }[];
    art: (name: string, embed: any) => {
        attachment: Buffer;
        name: string;
    }[];
    bar: (cur: number, max: number, len: number) => string;
    chunk: (text: unknown, maxLength?: number) => string[];
    fmtTime: (ms: number) => string;
    rich: (src: unknown) => string;
}
export declare function ui(opts?: {
    iconsDir?: string;
}): DiscordUI;
export declare function readMsg(message: any): DiscordMessage;
