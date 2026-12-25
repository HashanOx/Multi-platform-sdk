export interface DatabaseDriver {
    fetch: () => Promise<Record<string, unknown>>;
    save: (data: Record<string, unknown>) => Promise<unknown>;
    close?: () => Promise<unknown> | void;
    destroy?: () => Promise<unknown> | void;
    end?: () => Promise<unknown> | void;
}
export interface DatabaseSystem {
    database: DatabaseDriver;
    session: null;
}
export declare const Database: {
    create(url: string | null, name?: string): DatabaseSystem;
    close(system: DatabaseSystem): Promise<void>;
};
export default Database;
