export interface DetectedFileType {
    mime?: string;
    ext?: string;
}
/** Detect the file type of a buffer; returns `null` when unknown or unavailable. */
export declare function fileTypeFromBuffer(buf: Buffer): Promise<DetectedFileType | null>;
