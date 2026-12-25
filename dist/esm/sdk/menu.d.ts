export interface MenuCommand {
    command: string;
    use: string;
}
export interface MenuPlugin {
    tags?: string | string[];
    category?: string | string[];
    names?: string | string[];
    help?: string | string[];
    command?: string | string[];
    name?: string | string[];
    description?: string;
    use?: string;
    filePath?: string;
    file?: string;
}
export interface MenuCollectOptions {
    hidden?: string[];
    hide?: string[];
    disabled?: string[];
    disable?: string[];
}
export interface MenuCategory {
    [tag: string]: MenuCommand[];
}
export interface MenuCollected {
    tags: string[];
    category: MenuCategory;
}
export declare function collect(plugins: Iterable<MenuPlugin> | {
    values: () => Iterable<MenuPlugin>;
} | MenuPlugin[], opts?: MenuCollectOptions): MenuCollected;
export declare function box(items: MenuCommand[] | undefined, prefix: string): string;
export interface MenuRenderOptions {
    prefix?: string;
    header?: string;
    footer?: string;
}
export declare function renderText(collected: MenuCollected, opts?: MenuRenderOptions): string;
export interface MenuSection {
    title: string;
    rows: {
        title: string;
        description: string;
        id: string;
    }[];
}
export declare function renderSections(collected: MenuCollected, opts?: MenuRenderOptions): MenuSection[];
export declare function fillTemplate(msg: unknown, vars?: Record<string, unknown>): string;
export interface PageOptions extends MenuRenderOptions {
    tag?: string;
    page?: number;
    perPage?: number;
}
export interface Page<T> {
    items: T[];
    page: number;
    totalPages: number;
    total: number;
}
export declare function paginate<T>(items: T[], page?: number, perPage?: number): Page<T>;
export declare function pageId(tag: string, page: number, prefix?: string): string;
export declare function parsePageId(id: unknown): {
    tag: string;
    page: number;
} | null;
export interface PagedMenu {
    text: string;
    buttons: {
        id: string;
        text: string;
    }[];
    page: number;
    totalPages: number;
}
export declare function renderPage(collected: MenuCollected, opts?: PageOptions): PagedMenu;
export declare function pageKeyboard(paged: PagedMenu): {
    inline_keyboard: {
        text: string;
        callback_data: string;
    }[][];
};
