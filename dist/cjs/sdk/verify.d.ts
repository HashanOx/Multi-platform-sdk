export declare const STATUS: Record<string, string>;
export type VerificationStatus = string;
export interface VerificationRecord {
    userJid: string;
    groupJid: string;
    captcha: string | null;
    question: string | null;
    answer: string | null;
    attempts: number;
    createdAt: number;
    expiresAt: number;
    status: string;
    cptId: string | null;
}
export interface VerifierConfig {
    enabled?: boolean;
    captchaLength?: number;
    expiresIn?: number;
    maxAttempts?: number;
}
export interface VerifierOptions {
    config?: VerifierConfig;
    state?: Record<string, VerificationRecord>;
    chats?: Record<string, Record<string, unknown>> | ((jid: string) => Record<string, unknown>);
    save?: () => Promise<unknown>;
    logError?: (tag: string, err: unknown) => void;
    fetchGroupMetadata?: (groupJid: string, sock: SockLike) => Promise<any>;
}
interface SockLike {
    decodeJid: (jid: string) => string;
    sendMessage: (jid: string, content: unknown) => Promise<{
        key?: {
            id?: string;
        };
    }>;
    reply: (chat: string, text: string, msg?: unknown) => Promise<unknown>;
    groupRequestParticipantsUpdate?: (group: string, users: string[], action: string) => Promise<{
        status?: unknown;
    }[]>;
    findUserId?: (jid: string) => Promise<{
        phoneNumber?: string;
    } | null>;
    [key: string]: any;
}
interface JoinRequest {
    id?: string;
    participant?: string;
    action?: string;
}
interface ReplyMessage {
    fromMe?: boolean;
    quoted?: {
        id?: string;
    } | null;
    text?: string;
    sender?: string;
    chat?: string;
}
export declare function generateCaptcha(length?: number): string;
export interface Verifier {
    onJoinRequest: (sock: SockLike, update: JoinRequest) => Promise<void>;
    handleReply: (sock: SockLike, m: ReplyMessage) => Promise<boolean>;
    sweepExpired: () => boolean;
    state: Record<string, VerificationRecord>;
    config: Required<VerifierConfig>;
    STATUS: typeof STATUS;
}
export declare function createVerifier(opts?: VerifierOptions): Verifier;
export {};
