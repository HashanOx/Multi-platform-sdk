export declare function engine(): any;
export declare function Esc(text: unknown): string;
export declare function chop(text: unknown, max?: number): string[];
export type ChatAction = "typing" | "upload_photo" | "record_video" | "upload_video" | "record_voice" | "upload_voice" | "upload_document" | "choose_sticker" | "find_location" | "record_video_note" | "upload_video_note";
export declare function presence(ctx: any, action?: ChatAction | string): Promise<unknown>;
export declare function typing(ctx: any): Promise<unknown>;
export declare function reply(ctx: any, text: unknown, extra?: Record<string, unknown>): Promise<unknown>;
export declare function sendVideo(ctx: any, source: unknown, extra?: Record<string, unknown>): Promise<unknown>;
export declare function setBio(api: any, bio: unknown, language_code?: string): Promise<unknown>;
export declare function setName(api: any, name: unknown, language_code?: string): Promise<unknown>;
export declare function setShortDescription(api: any, desc: unknown, language_code?: string): Promise<unknown>;
export declare function keyboard(rows: (string[] | {
    text: string;
    callback_data: string;
})[][]): {
    reply_markup: unknown;
};
export declare function sendRetry<T>(fn: () => Promise<T>, tries?: number): Promise<T>;
export declare function fetchFile(ctx: any, fileId: string): Promise<Buffer>;
export declare function answerTap(ctx: any, text: unknown): Promise<unknown>;
export declare function sendReact(ctx: any, emoji?: string): Promise<unknown>;
export declare function deleteMessageReaction(ctx: any, message_id?: number): Promise<unknown>;
export declare function sendLivePhoto(ctx: any, source: unknown, extra?: Record<string, unknown>): Promise<unknown>;
export interface TelegramFile {
    kind: string;
    file_id: string;
    file_size: number;
}
export interface TelegramMessage {
    platform: "telegram";
    chatId: string;
    userId: string;
    username: string;
    text: string;
    messageId: number | null;
    files: TelegramFile[];
    raw: unknown;
    reply: (text: unknown, extra?: any) => Promise<unknown>;
    video: (source: unknown, extra?: Record<string, unknown>) => Promise<unknown>;
    react: (emoji?: string) => Promise<unknown>;
    download: (fileId?: string) => Promise<Buffer>;
}
export declare function readMsg(ctx: any): TelegramMessage;
export declare function mediaFile(data: unknown, filename?: string): unknown;
export declare function isConflict(err: unknown): boolean;
export interface ClassifiedError {
    kind: string;
    message: string;
    updateType: string;
    error: unknown;
}
export declare function classifyError(err: any): ClassifiedError;
export declare function cls(name: string): unknown;
export declare function hydrateFiles(): unknown;
export declare function sendVote(api: any, chatId: string | number, question: string, options: string[], extra?: Record<string, unknown>): Promise<unknown>;
export interface BotCommand {
    command: string;
    description: string;
}
export declare function setMyCommands(token: string, commands: BotCommand[]): Promise<boolean>;
export interface RichDraftOptions {
    message_thread_id?: number;
    can_stop?: boolean;
    keep_on_stop?: boolean;
}
export declare function sendRichMessageDraft(token: string, chatId: string | number, draftId: number, richMessage: Record<string, unknown>, _opts?: RichDraftOptions): Promise<boolean>;
export interface RichMessageOptions {
    reply_parameters?: Record<string, unknown>;
    reply_markup?: unknown;
    disable_notification?: boolean;
    protect_content?: boolean;
    message_thread_id?: number;
}
export declare function sendRichMessage(token: string, chatId: string | number, richMessage: Record<string, unknown>, _opts?: RichMessageOptions): Promise<any>;
import { Bot, Api, Composer, session, InlineKeyboard, Keyboard, InputMediaBuilder, InputFile, GrammyError, HttpError, BotError } from "grammy";
export { Bot, Api, Composer, session, InlineKeyboard, Keyboard, InputMediaBuilder, InputFile, GrammyError, HttpError, BotError };
