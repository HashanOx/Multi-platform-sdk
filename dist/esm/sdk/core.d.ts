export declare const _emoji: Record<string, string>;
export declare const _status: Record<string, string>;
export declare function emoji(key: string): string;
export declare function status(key: string, custom?: string): string;
export declare function sec(title: string): string;
export declare function panel(title: string, lines: string[], empty?: string): string;
export declare function texted(style: string, text: unknown): string;
export declare function jsonFmt(obj: unknown): string;
export declare function toTime(ms: number): string;
export declare function list(items: unknown[] | undefined, empty?: string): string;
export interface MatchResult {
    string: string;
    accuracy: number;
}
export declare function matcher(input: string, commands: (string | number)[]): MatchResult[];
export declare function pad(n: number | string, len?: number): string;
export declare function cap(text: unknown): string;
export declare function ucword(text: unknown): string;
export declare function greeting(hour?: number, lang?: string): string;
export declare function similarity(str1: unknown, str2: unknown): number;
export declare function toBytes(str: unknown): number;
export declare function logFile(msg: unknown, file?: string): boolean;
export interface Role {
    name: string;
    level: number | "";
}
export declare function role(level: unknown): Role;
export declare function xpForLevel(level: unknown): number;
export interface LevelStats {
    level: number;
    role: Role;
    curXp: number;
    nextXp: number;
    progress: number;
}
export declare function levelStats(xp: unknown): LevelStats;
export declare function example(isPrefix: string, command: string, botname: string): string;
export declare function toDate(ms: number): string;
export declare function timeReverse(ms: number): string;
export declare function formatNumber(n: unknown): string;
export declare function isUrl(str: unknown): boolean;
export declare function jsonFormat(err: unknown): string;
export declare function styled(platform: string, style: string, text: unknown): string;
export interface Styler {
    (s: string): string;
    whatsapp: (s: string) => string;
    telegram: (s: string) => string;
    discord: (s: string) => string;
    wa: (s: string) => string;
    tg: (s: string) => string;
    dc: (s: string) => string;
}
export declare const bold: Styler;
export declare const italic: Styler;
export declare const mono: Styler;
export declare const strike: Styler;
export declare const underline: Styler;
export declare const quote: Styler;
export declare const code: Styler;
export declare function spaced(title: unknown): string;
export declare function esc(text: unknown): string;
export interface UserCardData {
    name?: unknown;
    id?: unknown;
    username?: unknown;
    limit?: unknown;
    hit?: unknown;
    exp?: unknown;
    money?: unknown;
    warning?: unknown;
    accountCreated?: unknown;
    joined?: unknown;
    lastseen?: unknown;
    blocked?: unknown;
    banned?: unknown;
    bot?: unknown;
    registered?: unknown;
    usePrivate?: unknown;
    premium?: unknown;
    expired?: unknown;
    footer?: unknown;
}
export declare function userCard(platform: string, d?: UserCardData): string;
export declare function toTimeShort(ms: number): string;
export declare function formatSize(size: unknown): string;
export declare function isNumber(x: unknown): boolean;
export declare function getRandom<T>(list: T[] | string): T | string;
export declare function getRandom(list: number): number;
export declare function generateLink(text: unknown): string[];
export declare function socmed(url: unknown): boolean;
export declare function parseMention(text?: string, suffix?: string): string[];
export interface SizeLimit {
    oversize: boolean;
    size?: string;
    bytes?: number;
}
export declare function sizeLimit(size: unknown, maxMB: number): SizeLimit;
export declare const TG_DOWNLOAD_MAX = 20971520;
export declare const TG_UPLOAD_MAX = 52400000;
export declare const TG_PHOTO_MAX = 10485760;
export declare const TG_URL_PHOTO_MAX = 5242880;
export declare const TG_CAPTION_MAX = 1024;
export declare const TG_TEXT_MAX = 4096;
export declare const TG_CALLBACK_MAX = 64;
