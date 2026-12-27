import fs from "node:fs";
import path from "node:path";
import { Database } from "./database.js";
import { need } from "../sdk/loader.js";
import { decryptString, encryptString, resolveEncryptionKey } from "../sdk/crypto.js";
function baileys() {
    try {
        return need("baileys");
    }
    catch {
        return need("@whiskeysockets/baileys");
    }
}
export async function createAuthState(databaseUrl, name = "auth", opts = {}) {
    const B = baileys();
    if (typeof B.initAuthCreds !== "function" || !B.BufferJSON) {
        throw new Error("Baileys auth helpers are not available.");
    }
    const { initAuthCreds, BufferJSON } = B;
    const { database } = Database.create(databaseUrl || null, name);
    const toSafe = (value) => JSON.parse(JSON.stringify(value, BufferJSON.replacer));
    const revive = (value) => JSON.parse(JSON.stringify(value), BufferJSON.reviver);
    const encryptionKey = resolveEncryptionKey(opts.key);
    let raw;
    try {
        raw = (await database.fetch()) || {};
    }
    catch (e) {
        // A missing JSON file is handled by the driver (returns {}); anything
        // else (corrupt file/read error) must surface instead of being treated
        // as "no creds" and overwriting the existing auth state.
        if (e && e.code === "ENOENT")
            raw = {};
        else
            throw e;
    }
    // Encrypted payloads look like { encrypted: "<enc:v1:...>" }; plaintext ones
    // store { creds, keys } directly. Wrong/missing key throws (never wipes).
    let loaded = raw;
    if (raw && typeof raw.encrypted === "string") {
        loaded = JSON.parse(decryptString(raw.encrypted, encryptionKey));
    }
    let creds = loaded && loaded.creds ? revive(loaded.creds) : null;
    // Keys are kept as JSON-safe markers in memory and revived on read.
    let keys = loaded && loaded.keys && typeof loaded.keys === "object" ? loaded.keys : {};
    // Coalesce concurrent writes: if a save is already in flight, queue at most
    // one trailing save (snapshotting the latest creds/keys) and let every
    // concurrent caller await it instead of writing the whole state per update.
    let writing = null;
    let queued = null;
    if (!creds || typeof creds !== "object") {
        creds = initAuthCreds();
        keys = {};
        await persist();
    }
    function snapshot() {
        const payload = { creds: toSafe(creds), keys: toSafe(keys) };
        if (encryptionKey)
            return { encrypted: encryptString(JSON.stringify(payload), encryptionKey) };
        return payload;
    }
    async function writeNow() {
        await database.save(snapshot());
    }
    function persist() {
        if (writing) {
            if (!queued) {
                queued = writing
                    .catch(() => { })
                    .then(() => {
                    queued = null;
                    return persist();
                });
            }
            return queued;
        }
        const p = writeNow().finally(() => {
            if (writing === p)
                writing = null;
        });
        writing = p;
        return p;
    }
    return {
        state: {
            get creds() {
                return creds;
            },
            keys: {
                get: async (type, ids) => {
                    const out = {};
                    const store = keys[type] || {};
                    for (const id of ids) {
                        const rawValue = store[id];
                        if (rawValue === undefined)
                            continue;
                        try {
                            out[id] = revive(rawValue);
                        }
                        catch {
                            out[id] = rawValue;
                        }
                    }
                    return out;
                },
                set: async (data) => {
                    for (const type of Object.keys(data || {})) {
                        keys[type] = keys[type] || {};
                        for (const id of Object.keys(data[type] || {})) {
                            const value = data[type][id];
                            if (value === undefined || value === null) {
                                delete keys[type][id];
                                continue;
                            }
                            try {
                                keys[type][id] = toSafe(value);
                            }
                            catch {
                                keys[type][id] = value;
                            }
                        }
                    }
                    await persist();
                }
            }
        },
        saveCreds: persist,
        clear: async () => {
            creds = initAuthCreds();
            keys = {};
            await persist();
        },
        get creds() {
            return creds;
        },
        get keys() {
            return keys;
        }
    };
}
export class AuthFileCorruptError extends Error {
    path;
    cause;
    constructor(filePath, cause) {
        super(`Auth file is corrupt or unreadable: ${filePath}`);
        this.name = "AuthFileCorruptError";
        this.path = filePath;
        this.cause = cause;
    }
}
function fixAuthFileName(file) {
    return String(file).replace(/\//g, "__").replace(/\\/g, "__").replace(/:/g, "-");
}
/**
 * Folder-backed auth state in Baileys' multi-file layout (`creds.json` plus one
 * file per Signal key, `.tmp`/`.bak` companions for atomic writes). Byte
 * compatible with existing session folders, without relying on Baileys'
 * deprecated `useMultiFileAuthState()`.
 */
export async function createFolderAuthState(folder, B) {
    const b = B || baileys();
    if (typeof b.initAuthCreds !== "function" || !b.BufferJSON) {
        throw new Error("Baileys auth helpers are not available.");
    }
    const { initAuthCreds, BufferJSON } = b;
    const AppStateSyncKeyData = b.proto?.Message?.AppStateSyncKeyData;
    const info = await fs.promises.stat(folder).catch(() => null);
    if (info && !info.isDirectory()) {
        throw new Error(`found something that is not a directory at ${folder}, either delete it or specify a different location`);
    }
    if (!info)
        await fs.promises.mkdir(folder, { recursive: true });
    const locks = new Map();
    async function withFileLock(filePath, fn) {
        const previous = locks.get(filePath) || Promise.resolve();
        let release;
        const current = new Promise((resolve) => {
            release = resolve;
        });
        const tail = previous.then(() => current);
        locks.set(filePath, tail);
        await previous;
        try {
            return await fn();
        }
        finally {
            release();
            if (locks.get(filePath) === tail)
                locks.delete(filePath);
        }
    }
    const errorCode = (error) => error && typeof error === "object" && "code" in error && typeof error.code === "string"
        ? error.code
        : undefined;
    async function tryRead(filePath) {
        let raw;
        try {
            raw = await fs.promises.readFile(filePath, "utf8");
        }
        catch (error) {
            if (errorCode(error) === "ENOENT")
                return { kind: "missing" };
            throw error;
        }
        try {
            return { kind: "ok", value: JSON.parse(raw, BufferJSON.reviver) };
        }
        catch (error) {
            return { kind: "corrupt", cause: error };
        }
    }
    /** Read a JSON record, falling back to its known-good `.bak` copy. */
    async function readData(file) {
        const filePath = path.join(folder, fixAuthFileName(file));
        const bakPath = `${filePath}.bak`;
        return withFileLock(filePath, async () => {
            const primary = await tryRead(filePath);
            if (primary.kind === "ok")
                return primary.value;
            if (primary.kind === "missing") {
                const backup = await tryRead(bakPath);
                if (backup.kind === "ok")
                    return backup.value;
                if (backup.kind === "missing")
                    return null;
                throw new AuthFileCorruptError(bakPath, backup.cause);
            }
            const backup = await tryRead(bakPath);
            if (backup.kind === "ok")
                return backup.value;
            throw new AuthFileCorruptError(filePath, primary.cause);
        });
    }
    async function writeData(data, file) {
        const filePath = path.join(folder, fixAuthFileName(file));
        const tmpPath = `${filePath}.tmp`;
        const bakPath = `${filePath}.bak`;
        await withFileLock(filePath, async () => {
            // Only rotate the previous primary into .bak when it is valid JSON.
            // Otherwise a recovered-from-backup corrupt primary would overwrite the
            // only good copy with garbage on the next key update.
            let rotatePrevious = false;
            try {
                const current = await fs.promises.readFile(filePath, "utf8");
                JSON.parse(current, BufferJSON.reviver);
                rotatePrevious = true;
            }
            catch (error) {
                if (errorCode(error) !== "ENOENT")
                    rotatePrevious = false;
            }
            try {
                await fs.promises.writeFile(tmpPath, JSON.stringify(data, BufferJSON.replacer), {
                    encoding: "utf8",
                    mode: 0o600
                });
                if (rotatePrevious) {
                    await fs.promises.rename(filePath, bakPath).catch((error) => {
                        if (errorCode(error) !== "ENOENT")
                            throw error;
                    });
                }
                await fs.promises.rename(tmpPath, filePath);
            }
            catch (error) {
                try {
                    await fs.promises.unlink(tmpPath);
                }
                catch { }
                throw error;
            }
        });
    }
    async function unlinkIgnoreMissing(filePath) {
        try {
            await fs.promises.unlink(filePath);
        }
        catch (error) {
            if (errorCode(error) !== "ENOENT")
                throw error;
        }
    }
    async function removeData(file) {
        const filePath = path.join(folder, fixAuthFileName(file));
        await withFileLock(filePath, async () => {
            await Promise.all([
                unlinkIgnoreMissing(filePath),
                unlinkIgnoreMissing(`${filePath}.tmp`),
                unlinkIgnoreMissing(`${filePath}.bak`)
            ]);
        });
    }
    function decodeKey(value, type) {
        if (type === "app-state-sync-key" && value && typeof AppStateSyncKeyData?.fromObject === "function") {
            return AppStateSyncKeyData.fromObject(value);
        }
        return value;
    }
    const creds = (await readData("creds.json")) || initAuthCreds();
    const state = {
        creds,
        keys: {
            get: async (type, ids) => {
                const data = {};
                await Promise.all(ids.map(async (id) => {
                    const value = decodeKey(await readData(`${type}-${id}.json`), type);
                    if (value !== null && value !== undefined)
                        data[id] = value;
                }));
                return data;
            },
            set: async (data) => {
                const writes = [];
                const deletions = [];
                for (const type of Object.keys(data || {})) {
                    for (const id of Object.keys(data[type] || {})) {
                        const value = data[type][id];
                        const file = `${type}-${id}.json`;
                        if (value)
                            writes.push({ file, value });
                        else
                            deletions.push(file);
                    }
                }
                for (const w of writes)
                    await writeData(w.value, w.file);
                await Promise.all(deletions.map((file) => removeData(file)));
            }
        }
    };
    return {
        state,
        saveCreds: async () => writeData(state.creds, "creds.json"),
        clear: async () => {
            const entries = await fs.promises.readdir(folder).catch(() => []);
            await Promise.all(entries
                .filter((f) => f !== "creds.json" && (f.endsWith(".json") || f.endsWith(".json.tmp") || f.endsWith(".json.bak")))
                .map((f) => unlinkIgnoreMissing(path.join(folder, f))));
            state.creds = initAuthCreds();
            await writeData(state.creds, "creds.json");
        },
        get creds() {
            return state.creds;
        },
        get keys() {
            return state.keys;
        }
    };
}
export function authUrl(protocol, target) {
    const p = String(protocol || "json").toLowerCase();
    if (p === "json" || !target)
        return "";
    if (/:\/\//.test(target))
        return target;
    if (p === "sqlite")
        return `sqlite://${target}`;
    return `${p}://${target}`;
}
