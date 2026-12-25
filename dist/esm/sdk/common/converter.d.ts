import { Readable } from "node:stream";
export interface FfmpegResult {
    data: unknown;
    stream?: unknown;
    filename: string;
    buffer?: Buffer;
    toBuffer: () => Promise<Buffer>;
    clear: () => Promise<void>;
}
export interface FfmpegOptions {
    isAudio?: boolean;
    [key: string]: unknown;
}
export interface StickerOptions {
    packname?: string;
    author?: string;
}
export declare function isReadableStream(obj: unknown): boolean;
export declare function saveStreamToFile(stream: Readable, filePath: string): Promise<void>;
export declare function getSpawnEnv(): NodeJS.ProcessEnv;
export declare function runFfmpeg(args: string[]): Promise<void>;
export declare function runFfprobe(args: string[]): Promise<string>;
export declare function ffmpeg(bufferOrStream: Buffer | Readable, args?: string[], ext?: string, ext2?: string, opts?: FfmpegOptions): Promise<FfmpegResult>;
export declare function toPTT(buffer: Buffer, ext?: string): Promise<FfmpegResult>;
export declare function toAudio(buffer: Buffer, ext?: string): Promise<FfmpegResult>;
export declare function toVideo(buffer: Buffer, ext?: string): Promise<FfmpegResult>;
export declare function makeExif(packname?: string, author?: string, categories?: string[], extra?: Record<string, unknown>): Buffer;
export declare function addExif(webpBuffer: Buffer, packname?: string, author?: string, categories?: string[], extra?: Record<string, unknown>): Promise<Buffer>;
export declare function sticker(buffer: Buffer, options?: StickerOptions): Promise<Buffer>;
export interface ResizeOptions {
    proxy?: string;
}
export declare function resize(input: Buffer | string, width?: number, height?: number, opts?: ResizeOptions): Promise<Buffer | null>;
