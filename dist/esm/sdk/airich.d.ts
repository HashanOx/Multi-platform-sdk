export declare function newLayout(name: string, data: unknown, extra?: Record<string, unknown>): Record<string, unknown>;
export interface InlineEntity {
    key: string;
    metadata: Record<string, unknown>;
}
export interface EntityOptions {
    hyperlink?: boolean;
    citation?: boolean;
    latex?: boolean;
}
export declare function extractInlineEntities(text: string, opts?: EntityOptions): {
    text: string;
    inline_entities: InlineEntity[];
};
export interface TableMeta {
    title: string;
    rows: {
        items: string[];
        isHeading?: boolean;
    }[];
    unifiedRows: {
        is_header?: boolean;
        cells: string[];
        markdown_cells?: {
            text: string;
            inline_entities?: InlineEntity[];
        }[];
    }[];
}
export declare function toTableMetadata(rows: string[][], opts?: EntityOptions): TableMeta;
export declare const HL: {
    DEFAULT: number;
    KEYWORD: number;
    METHOD: number;
    STRING: number;
    NUMBER: number;
    COMMENT: number;
};
export interface CodeToken {
    codeContent: string;
    highlightType: number;
}
export declare function tokenizeAIRichCode(code: string, lang?: string): CodeToken[];
export interface RichSubMessage {
    messageType: number;
    messageText?: string;
    inlineEntities?: InlineEntity[];
    codeMetadata?: {
        codeLanguage: string;
        codeBlocks: CodeToken[];
    };
    tableMetadata?: {
        title: string;
        rows: {
            items: string[];
            isHeading?: boolean;
        }[];
    };
    gridImageMetadata?: unknown;
    contentItemsMetadata?: unknown;
}
export declare class AIRichBuilder {
    private client;
    private title;
    private footer;
    private contextInfo;
    private submessages;
    private sections;
    private richResponseSources;
    constructor(client?: {
        sendMessage: (jid: string, content: unknown, options?: unknown) => Promise<unknown>;
    } | null);
    setTitle(title: string): this;
    setFooter(footer: string): this;
    setContextInfo(obj: Record<string, unknown>): this;
    addText(text: string, opts?: EntityOptions): this;
    addCode(language: string, code: string): this;
    addTable(table: string[][], opts?: EntityOptions): this;
    addImage(image: string | Buffer | (string | Buffer)[]): this;
    addSuggest(suggestion: string | string[], opts?: {
        scroll?: boolean;
        layout?: string;
    }): this;
    addTip(text: string): this;
    addProcess(title: string): this;
    addSource(sources: string[] | string[][]): this;
    build(opts?: {
        forwarded?: boolean;
        quoted?: any;
        quotedParticipant?: string;
        botJid?: string;
    }): Record<string, unknown>;
    send(jid: string, opts?: {
        forwarded?: boolean;
        quoted?: any;
        quotedParticipant?: string;
        botJid?: string;
    } & Record<string, unknown>): Promise<unknown>;
}
export interface AIRichSpec {
    title?: string;
    footer?: string;
    contextInfo?: Record<string, unknown>;
    text?: string;
    textOptions?: EntityOptions;
    code?: {
        language: string;
        code: string;
    };
    table?: string[][];
    tableOptions?: EntityOptions;
    image?: string | Buffer | (string | Buffer)[];
    tip?: string;
    suggest?: string | string[];
    suggestOptions?: {
        scroll?: boolean;
        layout?: string;
    };
    process?: string;
    source?: string[] | string[][];
}
export declare function aiRichBuilderFromSpec(spec: AIRichSpec): AIRichBuilder;
