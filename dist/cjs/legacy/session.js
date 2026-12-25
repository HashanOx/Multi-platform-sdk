"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSession = createSession;
function createSession(opts = {}) {
    const memory = new Map();
    const blanks = opts.defaults || {};
    const clone = (value) => {
        try {
            if (typeof structuredClone === "function")
                return structuredClone(value);
        }
        catch { }
        return JSON.parse(JSON.stringify(value));
    };
    async function read(id) {
        const key = String(id);
        if (!memory.has(key)) {
            let data = typeof blanks === "function" ? blanks(key) : clone(blanks);
            try {
                const stored = await opts.load?.(key);
                if (stored && typeof stored === "object")
                    data = Object.assign({}, data, stored);
            }
            catch { }
            memory.set(key, data);
        }
        return memory.get(key);
    }
    async function write(id, data) {
        const key = String(id);
        memory.set(key, data);
        try {
            await opts.save?.(key, data);
        }
        catch { }
    }
    return {
        get: read,
        set: async (id, patch) => {
            const data = Object.assign(await read(id), patch || {});
            await write(id, data);
            return data;
        },
        session: async (id) => {
            const key = String(id);
            return {
                id: key,
                data: await read(key),
                save: async () => {
                    await write(key, (await read(key)) || {});
                },
                clear: async () => {
                    memory.delete(key);
                    try {
                        await opts.save?.(key, {});
                    }
                    catch { }
                }
            };
        },
        clear: async (id) => {
            const key = String(id);
            const had = memory.has(key);
            memory.delete(key);
            try {
                await opts.save?.(key, {});
            }
            catch { }
            return had;
        }
    };
}
