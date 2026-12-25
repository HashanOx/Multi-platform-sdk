import { normInteractive } from "../sdk/whatsapp.js";
export interface BuilderRow {
    kind: "reply" | "url" | "copy" | "call" | "list";
    id?: string;
    label: string;
    url?: string;
    code?: string;
    number?: string;
    title?: string;
    sections?: {
        title?: string;
        rows: {
            id: string;
            title: string;
            description?: string;
        }[];
    }[];
}
export declare class Buttons {
    private titleText;
    private subtitleText;
    private bodyText;
    private footerText;
    private overflowLimit;
    private overflowTitles;
    private overflowDividers;
    private media;
    private rows;
    setTitle(t: string): this;
    setSubtitle(t: string): this;
    setBody(t: string): this;
    setFooter(t: string): this;
    setImage(src: unknown, title?: string): this;
    setVideo(src: unknown, title?: string): this;
    addReply(id: string, label: string): this;
    addUrl(label: string, url: string): this;
    addCopy(label: string, code: string): this;
    addCall(label: string, number: string | number): this;
    addList(title: string, sections: BuilderRow["sections"]): this;
    setButtonLimit(limit?: number, opts?: {
        listTitle?: string;
        buttonTitle?: string;
        dividers?: number[] | "all";
    }): this;
    private toInputs;
    build(platform: "whatsapp" | "telegram" | "discord"): unknown;
    sendWhatsApp(sock: any, chat: string, quoted?: any): Promise<unknown>;
    sendTelegram(ctx: any): Promise<unknown>;
    sendDiscord(target: any): Promise<unknown>;
}
export declare function buttons(): Buttons;
export { normInteractive };
