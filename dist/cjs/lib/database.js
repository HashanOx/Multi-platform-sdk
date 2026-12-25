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
    catch {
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
        node_fs_1.default.writeFileSync(filePath, text);
    }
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
            for (const row of open().prepare("SELECT key, value FROM kv").all()) {
                try {
                    out[row.key] = JSON.parse(row.value);
                }
                catch { }
            }
            return out;
        },
        async save(data) {
            const d = open();
            const stmt = d.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
            const tx = d.transaction((obj) => {
                // Snapshot semantics: replace the whole store so removed keys stay removed.
                d.prepare("DELETE FROM kv").run();
                for (const k of Object.keys(obj || {}))
                    stmt.run(k, JSON.stringify(obj[k]));
            });
            tx(data);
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
    return {
        async fetch() {
            const out = {};
            for (const doc of await (await coll()).find({}).toArray()) {
                if (doc.key !== undefined) {
                    try {
                        out[doc.key] = JSON.parse(doc.value);
                    }
                    catch { }
                }
            }
            return out;
        },
        async save(data) {
            const c = await coll();
            const keys = Object.keys(data || {});
            await c.deleteMany({ key: { $nin: keys } });
            const ops = keys.map((k) => ({
                updateOne: { filter: { key: k }, update: { $set: { key: k, value: JSON.stringify(data[k]) } }, upsert: true }
            }));
            if (ops.length)
                await c.bulkWrite(ops);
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
    return {
        async fetch() {
            const out = {};
            const raw = await redisConn(url).hgetall(key);
            for (const k of Object.keys(raw || {})) {
                try {
                    out[k] = JSON.parse(raw[k]);
                }
                catch { }
            }
            return out;
        },
        async save(data) {
            const flat = {};
            for (const k of Object.keys(data || {}))
                flat[k] = JSON.stringify(data[k]);
            const conn = redisConn(url);
            const multi = conn.multi();
            multi.del(key);
            if (Object.keys(flat).length)
                multi.hset(key, flat);
            await multi.exec();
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
    return {
        async fetch() {
            const out = {};
            const [rows] = await (await mysqlPool(url, name)).query(`SELECT \`key\`, \`value\` FROM \`${table}\``);
            for (const row of rows) {
                try {
                    out[row.key] = JSON.parse(row.value);
                }
                catch { }
            }
            return out;
        },
        async save(data) {
            const pool = await mysqlPool(url, name);
            const conn = await pool.getConnection();
            try {
                await conn.beginTransaction();
                await conn.query(`DELETE FROM \`${table}\``);
                for (const k of Object.keys(data || {})) {
                    await conn.query(`INSERT INTO \`${table}\` (\`key\`, \`value\`) VALUES (?, ?)`, [k, JSON.stringify(data[k])]);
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
    return {
        async fetch() {
            const out = {};
            const r = await (await pgPool(url, name)).query(`SELECT key, value FROM ${table}`);
            for (const row of r.rows) {
                try {
                    out[row.key] = JSON.parse(row.value);
                }
                catch { }
            }
            return out;
        },
        async save(data) {
            const pool = await pgPool(url, name);
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                await client.query(`DELETE FROM ${table}`);
                for (const k of Object.keys(data || {})) {
                    await client.query(`INSERT INTO ${table} (key, value) VALUES ($1, $2)`, [k, JSON.stringify(data[k])]);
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
