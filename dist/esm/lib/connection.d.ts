import { EventEmitter } from "node:events";
import * as WA from "../sdk/whatsapp.js";
export interface PairingOptions {
    state?: boolean;
    number?: string;
    code?: string;
}
export interface ConnectionOptions {
    plugins_dir?: string;
    /** Set false to disable the legacy plugin loader (used by the modern adapter). */
    load_plugins?: boolean;
    session_dir?: string;
    online?: boolean;
    presence?: boolean | Record<string, unknown>;
    pairing?: PairingOptions;
    browser?: unknown;
    version?: unknown;
    syncFullHistory?: boolean;
    prefix?: string;
    bot?: ((id: string) => boolean) | null;
    /** Proxy URL for the Baileys socket and its HTTP requests (media, previews). */
    proxy?: string;
    reconnectBaseMs?: number;
    reconnectMaxMs?: number;
    [key: string]: unknown;
}
export interface ConnectionPlugin {
    run?: (m: any, ctx: any) => Promise<unknown> | unknown;
    command?: string | string[];
    name?: string;
    [key: string]: unknown;
}
export declare class Connection extends EventEmitter {
    opts: ConnectionOptions;
    extra: Record<string, unknown>;
    config: Record<string, any>;
    prefix: string;
    sock: any;
    /** Kept for compatibility; Baileys no longer ships an in-memory store. */
    store: any;
    messageCache: Map<string, unknown>;
    plugins: Map<string, ConnectionPlugin>;
    private closed;
    private reconnectTimer;
    private reconnectAttempts;
    private reconnectBaseMs;
    private reconnectMaxMs;
    private connecting;
    private watcher;
    private handshakeReady;
    constructor(opts?: ConnectionOptions, extra?: Record<string, unknown>);
    pluginDir(): string;
    matchCommand(plugin: ConnectionPlugin, command: string): boolean;
    private safePluginPath;
    loadPluginFile(full: string): void;
    loadPlugins(): void;
    parseCommand(text: unknown): {
        command: string;
        args: string[];
    } | null;
    private emitError;
    private waLogLevel;
    private traceEvent;
    connect(): Promise<unknown>;
    private link;
    private wantsPairingCode;
    private waitForPairingReady;
    maybePairing(sock: any, state: any): Promise<void>;
    onConnectionUpdate(update: any, B: any, _state: unknown): Promise<void>;
    onGroupParticipants(u: any): void;
    onGroupsUpdate(u: any): void;
    botFn(): ((id: string) => boolean) | null;
    serializeCtx(): Record<string, unknown>;
    isOwnNoise(m: any): boolean;
    handleMessage(raw: unknown): Promise<void>;
    runTapCommand(m: any, tapId: string): Promise<boolean>;
    extendSock(sock: any, B: any): void;
    get conn(): any;
    private requireSock;
    sendMessage(jid: string, content: unknown, options?: unknown): Promise<unknown>;
    reply(jid: string, text: unknown, quoted?: unknown): Promise<unknown>;
    sendPoll(jid: string, question: string, opts: string[] | {
        options?: string[];
    }, quoted?: unknown): Promise<unknown>;
    sendMessageModify(jid: string, text: unknown, quoted?: unknown, preview?: Record<string, any>): Promise<unknown>;
    sendFile(jid: string, src: unknown, filename?: string, caption?: string, quoted?: unknown): Promise<unknown>;
    sendSticker(jid: string, bufOrPath: Buffer, quoted?: unknown, meta?: {
        packname?: string;
        author?: string;
    }): Promise<unknown>;
    groupStatus(jid: string, content: unknown): Promise<unknown>;
    sendReact(jid: string, key: unknown, emoji?: string): Promise<unknown>;
    rejectCall(callId: string, callFrom: string): Promise<unknown>;
    watchCalls(fn: (call: any) => void): unknown;
    sendContact(jid: string, name: string, number: string, quoted?: unknown): Promise<unknown>;
    sendLinkPreview(jid: string, text: unknown, quoted?: unknown, preview?: Record<string, any>): Promise<unknown>;
    sendPtv(jid: string, src: unknown, quoted?: unknown, caption?: string): Promise<unknown>;
    sendAlbumMessage(jid: string, items: any[], quoted?: unknown): Promise<unknown[]>;
    sendProgress(jid: string, text: unknown, steps: string[], quoted?: unknown): Promise<unknown>;
    replyAI(jid: string, text: unknown, quoted?: unknown): Promise<unknown>;
    copyNForward(jid: string, msg: unknown, force?: boolean, options?: Record<string, unknown>): Promise<unknown>;
    forward(jid: string, msg: unknown, force?: boolean, options?: Record<string, unknown>): Promise<unknown>;
    downloadMediaMessage(msg: unknown, kind?: string): Promise<Buffer>;
    getCachedMessage(key: any): unknown;
    watchPoll(fn: (key: any, tally: unknown, updates: unknown[]) => void): void;
    groupAdmin(chat: string, action: WA.GroupAdminAction, users: string | string[]): Promise<unknown>;
    groupApprove(chat: string, users: string | string[], approve?: boolean): Promise<unknown>;
    broadcast(jids: string[], content: (jid: string) => unknown, gapMs?: number): Promise<WA.BroadcastResult[]>;
    typing(chat: string, action?: WA.PresenceAction, ms?: number): Promise<unknown>;
    sendButtons(jid: string, text: unknown, list: WA.ButtonInput[], footer?: string | null, quoted?: any, media?: WA.ButtonMedia, flow?: {
        messageParamsJson?: string;
    }): Promise<unknown>;
    sendIAMessage(jid: string, list: WA.ButtonInput[], quoted?: any, opts?: WA.IAMessageOptions): Promise<unknown>;
    sendGroupInvite(participant: string, groupJid: string, inviteCode: string, inviteTtl?: number | string, groupName?: string, caption?: string): Promise<unknown>;
    newsletterQuery(type: string, jid: string): Promise<unknown>;
    sendHtml(jid: string, opts?: WA.HtmlOptions): Promise<unknown>;
    sendAd(jid: string, text: unknown, ad: WA.AdReplyOptions, quoted?: unknown): Promise<unknown>;
    sendRichResponse(jid: string, blocks: WA.RichBlock[], opts?: WA.RichOptions): Promise<unknown>;
    deleteMessage(jid: string, keyOrId: unknown): Promise<unknown>;
    sendMetaMsg(jid: string, blocks: WA.MetaBlock[], opts?: WA.MetaOptions): Promise<unknown>;
    carousel(jid: string, cards: WA.CarouselCard[], opts?: WA.CarouselOptions): Promise<unknown>;
    close(): Promise<void>;
}
export default Connection;
