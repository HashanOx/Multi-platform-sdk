import { Cooldown, SpamDetection } from "./common/cooldown.js";
export { Cooldown, SpamDetection };
export declare function baileys(): any;
export declare function send(sock: any, chat: string, content: unknown, quoted?: unknown): Promise<unknown>;
export declare function forward(sock: any, chat: string, msg: unknown, force?: boolean, options?: Record<string, unknown>): Promise<unknown>;
export declare function reply(sock: any, chat: string, text: unknown, quoted?: unknown): Promise<unknown>;
export interface SendContext {
    quoted?: unknown;
    forward?: unknown;
    forceForward?: boolean;
    mentions?: string[];
}
export declare function sendWithContext(sock: any, chat: string, content: unknown, ctx?: SendContext): Promise<unknown>;
export declare function poll(sock: any, chat: string, question: string, options: string[], quoted?: unknown): Promise<unknown>;
export interface AdReplyOptions {
    title?: string;
    body?: string;
    url?: string;
    thumbnailUrl?: string;
    thumbnail?: Buffer;
    mediaType?: number;
    largeThumb?: boolean;
    showAd?: boolean;
}
export declare function adReply(opts?: AdReplyOptions): Record<string, unknown>;
export declare function sendAd(sock: any, chat: string, text: unknown, ad: AdReplyOptions, quoted?: unknown): Promise<unknown>;
export type MediaKind = "image" | "video" | "audio" | "document";
export declare function kindOf(name: unknown): MediaKind;
export declare function file(sock: any, chat: string, src: unknown, filename?: string, caption?: string, quoted?: unknown): Promise<unknown>;
export interface StickerOptions {
    raw?: boolean;
    packname?: string;
    author?: string;
}
export declare function sticker(sock: any, chat: string, buf: Buffer, quoted?: unknown, opts?: StickerOptions): Promise<unknown>;
export declare function react(sock: any, chat: string, key: unknown, emoji?: string): Promise<unknown>;
export interface QuickButton {
    id: string;
    text: string;
}
export interface UrlButton {
    url: string;
    text: string;
}
export interface CopyButton {
    copy: string;
    text: string;
}
export interface CallButton {
    call: string;
    text: string;
}
export interface ListSection {
    title: string;
    rows: unknown[];
}
export type ButtonInput = QuickButton | UrlButton | CopyButton | CallButton | ListSection | [string, string] | Record<string, unknown>;
export declare function quick(id: string | number, label: string): QuickButton;
export declare function url(link: string, label: string): UrlButton;
export declare function copy(code: string, label: string): CopyButton;
export declare function call(number: string | number, label: string): CallButton;
export declare function section(title: string, rows: unknown[]): ListSection;
export declare function menu(label: string, sections: unknown[]): {
    text: string;
    sections: unknown[];
};
export interface NativeFlowButton {
    name: string;
    buttonParamsJson: string;
}
export declare function normInteractive(b: ButtonInput): NativeFlowButton;
export interface ButtonMedia {
    image?: unknown;
    video?: unknown;
    gif?: boolean;
    title?: string;
    location?: {
        lat?: number;
        lng?: number;
        latitude?: number;
        longitude?: number;
        lon?: number;
    };
}
export interface SentKey {
    key: {
        remoteJid: string;
        fromMe: boolean;
        id: string;
    };
}
export declare function buttons(sock: any, chat: string, text: unknown, list: ButtonInput[], footer?: string | null, quoted?: any, media?: ButtonMedia | null, flow?: {
    messageParamsJson?: string;
}): Promise<SentKey>;
export declare function flow(sock: any, chat: string, text: unknown, list: ButtonInput[], footer?: string | null, quoted?: any, media?: ButtonMedia | null): Promise<unknown>;
export interface IAMessageOptions {
    content?: unknown;
    footer?: string;
    header?: string;
    media?: unknown;
    gif?: boolean;
}
export declare function sendIAMessage(sock: any, chat: string, list: ButtonInput[], quoted?: any, opts?: IAMessageOptions): Promise<unknown>;
export declare function normalizeContent(content: unknown): any;
export declare function tap(m: any): string | null;
export declare function mention(text: unknown): string[];
export interface ForwardInfo {
    forwarded: boolean;
    score: number;
}
export declare function forwardInfo(msg: any): ForwardInfo;
export declare function tallyPoll(pollCreation: unknown, pollUpdates: unknown[]): unknown;
export type PresenceAction = "composing" | "recording" | "paused" | "available" | "unavailable";
export declare function typing(sock: any, chat: string, action?: PresenceAction, ms?: number): Promise<unknown>;
export interface BroadcastResult {
    jid: string;
    ok: boolean;
    error?: unknown;
}
export declare function broadcast(sock: any, jids: string[], content: (jid: string) => unknown, gapMs?: number): Promise<BroadcastResult[]>;
export type GroupAdminAction = "promote" | "demote" | "add" | "remove";
export declare function groupAdmin(sock: any, chat: string, action: GroupAdminAction, users: string | string[]): Promise<unknown>;
export declare function groupApprove(sock: any, chat: string, users: string | string[], approve?: boolean): Promise<unknown>;
export declare function watchPoll(sock: any, getCreation: (key: any) => Promise<unknown>, fn: (key: any, tally: unknown, updates: unknown[]) => void): void;
export declare function delay(ms: number): Promise<void>;
export declare function download(mediaMsg: unknown, kind: string, sock?: any, fullMsg?: unknown): Promise<Buffer>;
export declare function media(sock: any, chat: string, buf: Buffer, kind: string, quoted?: unknown, extra?: Record<string, unknown>): Promise<unknown>;
export declare function rejectCall(sock: any, callId: string, callFrom: string): Promise<unknown>;
export interface HtmlOptions {
    id?: string;
    title?: string;
    html?: string;
    source?: string;
    quoted?: any;
    botJid?: string;
}
export declare function richContextInfo(quoted?: any, botJid?: string): Record<string, unknown>;
export declare function richMessageContext(responseId: string, disclaimerText?: string): Record<string, unknown>;
export declare function richMessageId(): string;
export declare function sendHtml(sock: any, chat: string, opts?: HtmlOptions): Promise<SentKey>;
export type RichBlock = {
    text: string;
} | {
    language: string;
    code: {
        highlightType: number;
        codeContent: string;
    }[] | string;
} | {
    title?: string;
    table: {
        isHeading?: boolean;
        items: string[];
    }[] | {
        headers: string[];
        rows: string[][];
    };
};
export interface RichOptions {
    disclaimerText?: string;
    quoted?: any;
}
export declare function sendRichResponse(sock: any, chat: string, blocks: RichBlock[], opts?: RichOptions): Promise<SentKey>;
export declare function watchCalls(sock: any, fn: (call: any) => void): void;
export type MetaBlock = {
    text: string;
} | {
    code: string;
    language?: string;
} | {
    table: {
        title?: string;
        headers: string[];
        rows: string[][];
    };
};
export interface MetaOptions {
    title?: string;
    footer?: string;
    quoted?: any;
}
export declare function sendMetaMsg(sock: any, chat: string, blocks: MetaBlock[], opts?: MetaOptions): Promise<SentKey>;
export interface CarouselCard {
    image?: unknown;
    video?: unknown;
    title?: string;
    body?: string;
    footer?: string;
    buttons?: ButtonInput[];
}
export interface CarouselOptions {
    text?: string;
    title?: string;
    footer?: string;
    quoted?: any;
}
export declare function deleteMessage(sock: any, chat: string, keyOrId: unknown): Promise<unknown>;
export declare function carousel(sock: any, chat: string, cards: CarouselCard[], opts?: CarouselOptions): Promise<SentKey>;
export declare function groupInvite(sock: any, participant: string, groupJid: string, inviteCode: string, inviteTtl?: number | string, groupName?: string, caption?: string): Promise<unknown>;
export declare function newsletterQuery(sock: any, type: string, jid: string): Promise<unknown>;
export declare function markRead(sock: any, ...keys: any[]): Promise<unknown>;
export declare function presenceSubscribe(sock: any, jid: string): Promise<unknown>;
