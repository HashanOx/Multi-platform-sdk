import { EventEmitter } from "node:events";
export interface VoiceJoinOptions {
    channelId: string;
    guildId: string;
    adapterCreator: unknown;
    selfDeaf?: boolean;
    selfMute?: boolean;
}
export declare class DiscordVoice extends EventEmitter {
    private conn;
    private fail;
    private player;
    private silenced;
    private guildId;
    join(opts: VoiceJoinOptions): this;
    play(source: unknown, opts?: Record<string, unknown>): this;
    stop(): this;
    silent(value?: boolean): Promise<boolean>;
    get isSilenced(): boolean;
    get joined(): boolean;
    leave(quiet?: boolean): this;
    end(): Promise<void>;
}
export declare const DcVoice: typeof DiscordVoice;
