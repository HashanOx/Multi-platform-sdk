"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Database = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const loader_js_1 = require("../sdk/loader.js");
function writeFileAtomic(filePath, data) {
    const text = JSON.stringify(data == null ? {} : data, null, 2);
    node_fs_1.default.mkdirSync(node_path_1.default.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${node_crypto_1.default.randomBytes(6).toString("hex")}.tmp`;
    let fd = null;
    try {
        fd = node_fs_1.default.openSync(tmp, "w");
        node_fs_1.default.writeSync(fd, text);
        node_fs_1.default.fsyncSync(fd);
        node_fs_1.default.closeSync(fd);
        fd = null;
        node_fs_1.default.renameSync(tmp, filePath);
    }
    catch (error) {
        if (fd !== null) {
            try {
                node_fs_1.default.closeSync(fd);
            }
            catch { }
        }
        try {
            node_fs_1.default.unlinkSync(tmp);
        }
        catch { }
        // Never fall back to a non-atomic overwrite: a failed rename means the
        // write could not be completed safely, so report it instead of risking a
        // truncated database file.
        throw error;
    }
}
/** Assign an own property even for keys like `__proto__`. */
function setOwn(target, key, value) {
    if (key === "__proto__") {
        Object.defineProperty(target, key, {
            value,
            enumerable: true,
            writable: true,
            configurable: true
        });
    }
    else {
        target[key] = value;
    }
}
function serializeValue(value) {
    const json = JSON.stringify(value);
    return json === undefined ? "null" : json;
}
function createDeltaTracker() {
    let last = null;
    return {
        reset(data, corruptKeys = []) {
            const map = new Map();
            for (const k of Object.keys(data || {}))
                map.set(k, serializeValue(data[k]));
            for (const k of corruptKeys)
                if (!map.has(k))
                    map.set(k, "\u0000corrupt");
            last = map;
        },
        hasBaseline() {
            return last !== null;
        },
        diff(data) {
            const next = new Map();
            const changed = [];
            const removed = [];
            const obj = data || {};
            for (const k of Object.keys(obj)) {
                const json = serializeValue(obj[k]);
                next.set(k, json);
                if (!last || last.get(k) !== json)
                    changed.push([k, json]);
            }
            if (last)
                for (const k of last.keys())
                    if (!next.has(k))
                        removed.push(k);
            return { changed, removed, next };
        },
        commit(next) {
            last = next;
        }
    };
}
function jsonDriver(file) {
    return {
        async fetch() {
            let raw;
            try {
                raw = await node_fs_1.default.promises.readFile(file, "utf8");
            }
            catch (e) {
                if (e && e.code === "ENOENT")
                    return {};
                throw e;
            }
            try {
                const parsed = JSON.parse(raw);
                return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
            }
            catch (e) {
                throw new Error(`Corrupt database file ${file}: ${e?.message || e}`, { cause: e });
            }
        },
        async save(data) {
            writeFileAtomic(file, data);
        },
        async close() {
            return;
        }
    };
}
function sqliteDriver(file) {
    let db = null;
    const tracker = createDeltaTracker();
    const open = () => {
        if (!db) {
            const BetterSqlite3 = (0, loader_js_1.need)("better-sqlite3");
            node_fs_1.default.mkdirSync(node_path_1.default.dirname(file), { recursive: true });
            db = new BetterSqlite3(file);
            db.exec("CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
        }
        return db;
    };
    return {
        async fetch() {
            const out = {};
            const corrupt = [];
            for (const row of open().prepare("SELECT key, value FROM kv").all()) {
                try {
                    setOwn(out, String(row.key), JSON.parse(row.value));
                }
                catch {
                    corrupt.push(row.key);
                }
            }
            tracker.reset(out, corrupt);
            return out;
        },
        async save(data) {
            const d = open();
            const delta = tracker.diff(data);
            const fullReplace = !tracker.hasBaseline();
            if (!fullReplace && !delta.changed.length && !delta.removed.length) {
                tracker.commit(delta.next);
                return;
            }
            const upsert = d.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
            const remove = d.prepare("DELETE FROM kv WHERE key = ?");
            const tx = d.transaction(() => {
                if (fullReplace) {
                    // No baseline yet: replace the whole store so stale keys are removed.
                    d.prepare("DELETE FROM kv").run();
                }
                else {
                    for (const k of delta.removed)
                        remove.run(k);
                }
                for (const [k, json] of delta.changed)
                    upsert.run(k, json);
            });
            tx();
            tracker.commit(delta.next);
        },
        async close() {
            if (db) {
                try {
                    db.close();
                }
                catch { }
                db = null;
            }
        }
    };
}
const mongoClients = new Map();
function mongoDb(url) {
    let p = mongoClients.get(url);
    if (!p) {
        p = (async () => {
            const { MongoClient } = (0, loader_js_1.need)("mongodb");
            const client = new MongoClient(url);
            await client.connect();
            return client;
        })();
        mongoClients.set(url, p);
        p.catch(() => mongoClients.delete(url));
    }
    return p;
}
function mongoDriver(url, name) {
    const coll = async () => (await mongoDb(url)).db().collection("sdk_" + (name || "sdk"));
    const tracker = createDeltaTracker();
    return {
        async fetch() {
            const out = {};
            const corrupt = [];
            for (const doc of await (await coll()).find({}).toArray()) {
                if (doc.key !== undefined) {
                    try {
                        setOwn(out, String(doc.key), JSON.parse(doc.value));
                    }
                    catch {
                        corrupt.push(String(doc.key));
                    }
                }
            }
            tracker.reset(out, corrupt);
            return out;
        },
        async save(data) {
            const c = await coll();
            const delta = tracker.diff(data);
            const fullReplace = !tracker.hasBaseline();
            if (!fullReplace && !delta.changed.length && !delta.removed.length) {
                tracker.commit(delta.next);
                return;
            }
            if (fullReplace)
                await c.deleteMany({ key: { $nin: [...delta.next.keys()] } });
            else if (delta.removed.length)
                await c.deleteMany({ key: { $in: delta.removed } });
            const ops = delta.changed.map(([k, json]) => ({
                updateOne: { filter: { key: k }, update: { $set: { key: k, value: json } }, upsert: true }
            }));
            if (ops.length)
                await c.bulkWrite(ops);
            tracker.commit(delta.next);
        },
        async close() {
            const p = mongoClients.get(url);
            if (p) {
                mongoClients.delete(url);
                try {
                    const client = await p;
                    await client.close();
                }
                catch { }
            }
        }
    };
}
const redisClients = new Map();
function redisConn(url) {
    let client = redisClients.get(url);
    if (!client) {
        const Redis = (0, loader_js_1.need)("ioredis");
        client = new Redis(url);
        client.on?.("error", () => { });
        redisClients.set(url, client);
    }
    return client;
}
function redisDriver(url, name) {
    const key = "sdk:" + (name || "sdk");
    const tracker = createDeltaTracker();
    return {
        async fetch() {
            const out = {};
            const corrupt = [];
            const raw = await redisConn(url).hgetall(key);
            for (const k of Object.keys(raw || {})) {
                try {
                    setOwn(out, k, JSON.parse(raw[k]));
                }
                catch {
                    corrupt.push(k);
                }
            }
            tracker.reset(out, corrupt);
            return out;
        },
        async save(data) {
            const delta = tracker.diff(data);
            const fullReplace = !tracker.hasBaseline();
            if (!fullReplace && !delta.changed.length && !delta.removed.length) {
                tracker.commit(delta.next);
                return;
            }
            const conn = redisConn(url);
            const multi = conn.multi();
            if (fullReplace)
                multi.del(key);
            else if (delta.removed.length)
                multi.hdel(key, ...delta.removed);
            if (delta.changed.length)
                multi.hset(key, Object.fromEntries(delta.changed));
            await multi.exec();
            tracker.commit(delta.next);
        },
        async close() {
            const client = redisClients.get(url);
            if (client) {
                try {
                    await client.quit();
                }
                catch { }
                redisClients.delete(url);
            }
        }
    };
}
const mysqlPools = new Map();
const mysqlTables = new Set();
function tableName(name) {
    return "kv_" + String(name || "sdk").replace(/[^A-Za-z0-9_]/g, "_");
}
function mysqlPool(url, name) {
    let p = mysqlPools.get(url);
    if (!p) {
        p = (async () => {
            const mysql = (0, loader_js_1.need)("mysql2/promise");
            const pool = mysql.createPool(url);
            return pool;
        })();
        mysqlPools.set(url, p);
        p.catch(() => mysqlPools.delete(url));
    }
    const table = tableName(name);
    const cacheKey = url + "|" + table;
    return p.then(async (pool) => {
        if (!mysqlTables.has(cacheKey)) {
            await pool.query(`CREATE TABLE IF NOT EXISTS \`${table}\` (\`key\` VARCHAR(255) PRIMARY KEY, \`value\` LONGTEXT NOT NULL)`);
            mysqlTables.add(cacheKey);
        }
        return pool;
    });
}
function mysqlDriver(url, name) {
    const table = tableName(name);
    const tracker = createDeltaTracker();
    return {
        async fetch() {
            const out = {};
            const corrupt = [];
            const [rows] = await (await mysqlPool(url, name)).query(`SELECT \`key\`, \`value\` FROM \`${table}\``);
            for (const row of rows) {
                try {
                    setOwn(out, String(row.key), JSON.parse(row.value));
                }
                catch {
                    corrupt.push(row.key);
                }
            }
            tracker.reset(out, corrupt);
            return out;
        },
        async save(data) {
            const delta = tracker.diff(data);
            const fullReplace = !tracker.hasBaseline();
            if (!fullReplace && !delta.changed.length && !delta.removed.length) {
                tracker.commit(delta.next);
                return;
            }
            const pool = await mysqlPool(url, name);
            const conn = await pool.getConnection();
            try {
                await conn.beginTransaction();
                if (fullReplace)
                    await conn.query(`DELETE FROM \`${table}\``);
                else {
                    for (const k of delta.removed) {
                        await conn.query(`DELETE FROM \`${table}\` WHERE \`key\` = ?`, [k]);
                    }
                }
                for (const [k, json] of delta.changed) {
                    await conn.query(`INSERT INTO \`${table}\` (\`key\`, \`value\`) VALUES (?, ?) ON DUPLICATE KEY UPDATE \`value\` = VALUES(\`value\`)`, [k, json]);
                }
                await conn.commit();
            }
            catch (e) {
                try {
                    await conn.rollback();
                }
                catch { }
                throw e;
            }
            finally {
                try {
                    conn.release();
                }
                catch { }
            }
            tracker.commit(delta.next);
        },
        async close() {
            const p = mysqlPools.get(url);
            if (p) {
                mysqlPools.delete(url);
                for (const k of [...mysqlTables])
                    if (k.startsWith(url + "|"))
                        mysqlTables.delete(k);
                try {
                    const pool = await p;
                    await pool.end();
                }
                catch { }
            }
        }
    };
}
const pgPools = new Map();
const pgTables = new Set();
function pgPool(url, name) {
    let p = pgPools.get(url);
    if (!p) {
        p = (async () => {
            const { Pool } = (0, loader_js_1.need)("pg");
            const pool = new Pool({ connectionString: url });
            return pool;
        })();
        pgPools.set(url, p);
        p.catch(() => pgPools.delete(url));
    }
    const table = tableName(name);
    const cacheKey = url + "|" + table;
    return p.then(async (pool) => {
        if (!pgTables.has(cacheKey)) {
            await pool.query(`CREATE TABLE IF NOT EXISTS ${table} (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
            pgTables.add(cacheKey);
        }
        return pool;
    });
}
function pgDriver(url, name) {
    const table = tableName(name);
    const tracker = createDeltaTracker();
    return {
        async fetch() {
            const out = {};
            const corrupt = [];
            const r = await (await pgPool(url, name)).query(`SELECT key, value FROM ${table}`);
            for (const row of r.rows) {
                try {
                    setOwn(out, String(row.key), JSON.parse(row.value));
                }
                catch {
                    corrupt.push(row.key);
                }
            }
            tracker.reset(out, corrupt);
            return out;
        },
        async save(data) {
            const delta = tracker.diff(data);
            const fullReplace = !tracker.hasBaseline();
            if (!fullReplace && !delta.changed.length && !delta.removed.length) {
                tracker.commit(delta.next);
                return;
            }
            const pool = await pgPool(url, name);
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                if (fullReplace)
                    await client.query(`DELETE FROM ${table}`);
                else {
                    for (const k of delta.removed) {
                        await client.query(`DELETE FROM ${table} WHERE key = $1`, [k]);
                    }
                }
                for (const [k, json] of delta.changed) {
                    await client.query(`INSERT INTO ${table} (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, json]);
                }
                await client.query("COMMIT");
            }
            catch (e) {
                try {
                    await client.query("ROLLBACK");
                }
                catch { }
                throw e;
            }
            finally {
                try {
                    client.release();
                }
                catch { }
            }
            tracker.commit(delta.next);
        },
        async close() {
            const p = pgPools.get(url);
            if (p) {
                pgPools.delete(url);
                for (const k of [...pgTables])
                    if (k.startsWith(url + "|"))
                        pgTables.delete(k);
                try {
                    const pool = await p;
                    await pool.end();
                }
                catch { }
            }
        }
    };
}
function protoOf(url) {
    if (!url)
        return "json";
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(url)) {
        // Bare path (e.g. "./data.json", "/var/lib/bot.db") → JSON file.
        return "json";
    }
    try {
        const p = new URL(url).protocol.replace(":", "");
        if (p === "mongodb" || p === "mongodb+srv")
            return "mongodb";
        if (p === "redis" || p === "rediss")
            return "redis";
        if (p === "mysql" || p === "mysql2")
            return "mysql";
        if (p === "postgres" || p === "postgresql")
            return "pg";
        if (p === "sqlite" || p === "file")
            return "sqlite";
        return p || "json";
    }
    catch {
        return "json";
    }
}
/** Extract a filesystem path from `scheme://path` style URLs. */
function urlPath(url) {
    const idx = url.indexOf("://");
    const rest = idx >= 0 ? url.slice(idx + 3) : url;
    return rest || "";
}
exports.Database = {
    create(url, name) {
        const n = name || "sdk";
        const defaultJson = node_path_1.default.join(process.cwd(), "data", n + ".json");
        const defaultSqlite = node_path_1.default.join(process.cwd(), "data", n + ".db");
        if (!url) {
            return { database: jsonDriver(defaultJson), session: null };
        }
        const proto = protoOf(url);
        if (proto === "json") {
            let file = defaultJson;
            if (/^(json|file):\/\//i.test(url)) {
                const p = urlPath(url);
                if (p)
                    file = node_path_1.default.resolve(p);
            }
            else if (url !== "json" && !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(url)) {
                file = node_path_1.default.resolve(url);
            }
            return { database: jsonDriver(file), session: null };
        }
        if (proto === "sqlite") {
            const raw = /^sqlite:\/\//i.test(url) ? urlPath(url) : /^file:\/\//i.test(url) ? urlPath(url) : url;
            // "sqlite://./bot.db" → "./bot.db"; "sqlite:///tmp/bot.db" → "/tmp/bot.db"
            const cleaned = raw === "" ? defaultSqlite : raw.startsWith("/") ? raw : raw.replace(/^\.\//, "./");
            return { database: sqliteDriver(node_path_1.default.resolve(cleaned || defaultSqlite)), session: null };
        }
        if (proto === "mongodb")
            return { database: mongoDriver(url, n), session: null };
        if (proto === "redis")
            return { database: redisDriver(url, n), session: null };
        if (proto === "mysql")
            return { database: mysqlDriver(url, n), session: null };
        if (proto === "pg")
            return { database: pgDriver(url, n), session: null };
        throw new Error("Unknown database protocol for URL: " + url);
    },
    async close(system) {
        const db = system.database;
        if (db && typeof db.close === "function") {
            try {
                await db.close();
            }
            catch { }
        }
        if (db && typeof db.destroy === "function") {
            try {
                await db.destroy();
            }
            catch { }
        }
        if (db && typeof db.end === "function") {
            try {
                await db.end();
            }
            catch { }
        }
        system.session = null;
    }
};
exports.default = exports.Database;
