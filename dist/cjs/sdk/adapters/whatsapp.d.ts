import { Connection } from "../../lib/connection.js";
import type { SessionPlatform, SessionOptions } from "../session-types.js";
import { BaseAdapter } from "./base.js";
import type { IncomingMedia } from "../message.js";
import * as WA from "../whatsapp.js";
/** Extract normalized media metadata from a serialized WhatsApp message. */
export declare function extractWhatsAppMedia(m: any): IncomingMedia | undefined;
export declare class WhatsAppAdapter extends BaseAdapter {
    readonly platform: SessionPlatform;
    readonly sessionId: string;
    readonly accountId: string;
    private _conn;
    private initialized;
    private readonly opts;
    private readonly lastSent;
    private rememberSent;
    constructor(sessionId: string, accountId: string, opts?: Partial<SessionOptions>);
    initialize(): Promise<void>;
    private normalize;
    connect(): Promise<void>;
    disconnect(): Promise<void>;
    destroy(): Promise<void>;
    /** Send unified rich content (text/media/poll/buttons/selects) on WhatsApp. */
    sendContent(chatId: string, content: unknown, opts?: unknown): Promise<unknown>;
    sendMessage(chatId: string, content: unknown, opts?: unknown): Promise<unknown>;
    getCapabilities(): string[];
    private requireConn;
    private requireSock;
    /** True when the bot account is an admin in the given WhatsApp group. */
    isBotAdmin(chatId: string): Promise<boolean>;
    private get sock();
    groupMetadata(chatId: string): Promise<any>;
    groupAdmin(chatId: string, action: WA.GroupAdminAction, users: string | string[]): Promise<unknown>;
    promote(chatId: string, users: string | string[]): Promise<unknown>;
    demote(chatId: string, users: string | string[]): Promise<unknown>;
    addParticipants(chatId: string, users: string | string[]): Promise<unknown>;
    removeParticipants(chatId: string, users: string | string[]): Promise<unknown>;
    groupApprove(chatId: string, users: string | string[], approve?: boolean): Promise<unknown>;
    groupRequestParticipants(chatId: string): Promise<unknown[]>;
    leaveGroup(chatId: string): Promise<unknown>;
    groupInviteCode(chatId: string): Promise<unknown>;
    setGroupSubject(chatId: string, subject: string): Promise<unknown>;
    setGroupDescription(chatId: string, description: string): Promise<unknown>;
    setGroupAnnounce(chatId: string, announce?: boolean): Promise<unknown>;
    setGroupRestrict(chatId: string, restrict?: boolean): Promise<unknown>;
    rejectCall(callId: string, callFrom: string): Promise<unknown>;
    watchCalls(fn: (call: any) => void): unknown;
    watchPoll(fn: (key: any, tally: unknown, updates: unknown[]) => void): void;
    getCachedMessage(key: unknown): unknown;
    sendButtons(chatId: string, text: unknown, buttons: WA.ButtonInput[], opts?: {
        footer?: string | null;
        quoted?: unknown;
        media?: WA.ButtonMedia | null;
        flow?: {
            messageParamsJson?: string;
        };
    }): Promise<unknown>;
    sendIAMessage(chatId: string, buttons: WA.ButtonInput[], opts?: {
        content?: unknown;
        footer?: string;
        header?: string;
        media?: unknown;
        gif?: boolean;
        quoted?: unknown;
    }): Promise<unknown>;
    sendCarousel(chatId: string, cards: WA.CarouselCard[], opts?: WA.CarouselOptions): Promise<unknown>;
    sendAd(chatId: string, text: unknown, ad: WA.AdReplyOptions, quoted?: unknown): Promise<unknown>;
    sendHtml(chatId: string, opts?: WA.HtmlOptions): Promise<unknown>;
    sendRichResponse(chatId: string, blocks: WA.RichBlock[], opts?: WA.RichOptions): Promise<unknown>;
    sendMetaMessage(chatId: string, blocks: WA.MetaBlock[], opts?: WA.MetaOptions): Promise<unknown>;
    sendAlbum(chatId: string, items: unknown[], quoted?: unknown): Promise<unknown[]>;
    sendProgress(chatId: string, text: unknown, steps: string[], quoted?: unknown): Promise<unknown>;
    sendContact(chatId: string, name: string, number: string, quoted?: unknown): Promise<unknown>;
    sendPtv(chatId: string, src: unknown, quoted?: unknown, caption?: string): Promise<unknown>;
    deleteMessage(chatId: string, keyOrId: unknown): Promise<unknown>;
    newsletterQuery(type: string, jid: string): Promise<unknown>;
    get conn(): Connection | null;
}
