export interface PermissionOptions {
    ownerJid?: string;
    owners?: (string | number)[];
    premium?: (string | number)[];
    admins?: (string | number)[];
    db?: {
        users?: Record<string, {
            premium?: boolean;
            admin?: boolean;
        }>;
    };
}
interface MinimalSock {
    user?: {
        id?: string;
    };
    sendMessage?: (jid: string, content: unknown) => Promise<unknown>;
}
export declare class Notifier {
    private sock;
    private ownerJid;
    private queue;
    private sending;
    constructor(sock: MinimalSock | null, ownerJid: string);
    send(text: string): Promise<void>;
    private process;
}
export type PermissionLevel = "owner" | "premium" | "admin" | "user";
export declare function getPermission(sender: unknown, opts?: PermissionOptions): PermissionLevel;
export declare function isOwner(sender: unknown, opts?: PermissionOptions): boolean;
export declare function isPremium(sender: unknown, opts?: PermissionOptions): boolean;
interface GroupParticipant {
    id?: string;
    admin?: string | boolean | null;
}
interface GroupMetadataLike {
    participants?: GroupParticipant[];
}
export declare function isAdmin(sender: unknown, groupMetadata?: GroupMetadataLike | null): boolean;
export declare function isBotAdmin(groupMetadata: GroupMetadataLike | null | undefined, sock?: {
    user?: {
        id?: string;
    };
} | null): boolean;
export {};
