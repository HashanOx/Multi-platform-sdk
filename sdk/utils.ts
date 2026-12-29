import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { fileTypeFromBuffer } from "./common/filetype.js";

export function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function uuid(): string {
  return randomUUID();
}

export function makeId(len?: number): string {
  const raw = Number(len);
  const n = Number.isFinite(raw) && raw > 0 ? Math.min(Math.floor(raw), 1024) : 8;
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < n; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

const MAX_FETCH_SIZE = 50 * 1024 * 1024; // 50 MB

function isBlockedHost(hostname: string): boolean {
  let host = String(hostname || "").toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  const bare = host.replace(/\.$/, "");
  if (!bare) return true;
  if (
    bare === "localhost" ||
    bare.endsWith(".localhost") ||
    bare.endsWith(".local") ||
    bare.endsWith(".internal")
  )
    return true;
  if (
    /^127\./.test(bare) ||
    /^10\./.test(bare) ||
    /^192\.168\./.test(bare) ||
    /^169\.254\./.test(bare) ||
    /^0\./.test(bare)
  )
    return true;
  if (/^172\.(1[6-9]|2[0-9]|3[01])\./.test(bare)) return true;
  if (/^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\./.test(bare)) return true;
  if (bare === "::" || bare === "::1" || bare === "::ffff:0.0.0.0") return true;
  if (/^f[cd][0-9a-f]{0,2}:/.test(bare) || /^fe[89ab][0-9a-f]:/.test(bare)) return true;
  if (/^::ffff:/.test(bare)) return true; // IPv4-mapped IPv6
  return false;
}

function isBlockedUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return true;
    return isBlockedHost(u.hostname);
  } catch {
    return true;
  }
}

const MAX_REDIRECTS = 5;

/** Guarded HTTP(S) fetch: blocks private/internal hosts, caps body at 50 MB and supports timeouts. */
export async function fetchUrl(url: string, opts: RequestInit = {}): Promise<Response> {
  if (isBlockedUrl(url))
    throw new Error("Fetch blocked: URL must be http/https and not point to a private/internal address.");
  const controller = new AbortController();
  const { timeout: _timeout, ...fetchOpts } = opts as RequestInit & { timeout?: number };
  const rawTimeout = (opts as any).timeout;
  const parsedTimeout = rawTimeout === undefined ? 30000 : Number(rawTimeout);
  const timeoutMs = Number.isFinite(parsedTimeout) ? Math.max(0, parsedTimeout) : 30000;
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const callerSignal = fetchOpts.signal;
    const signal =
      callerSignal && typeof (AbortSignal as any).any === "function"
        ? (AbortSignal as any).any([controller.signal, callerSignal])
        : controller.signal;
    const baseInit: RequestInit = { headers: { "User-Agent": "Mozilla/5.0" }, ...fetchOpts };
    let currentUrl = url;
    let res: Response;
    let redirects = 0;
    let previousOrigin = new URL(url).origin;
    // Follow redirects manually so every hop is validated before any request
    // is made to it. Native `redirect: "follow"` would connect to an internal
    // redirect target first and only reveal `res.url` afterwards.
    for (;;) {
      res = await fetch(currentUrl, { ...baseInit, redirect: "manual", signal });
      const status = res.status;
      if (status < 300 || status > 399) break;
      if (![301, 302, 303, 307, 308].includes(status)) break;
      const location = res.headers.get("location");
      if (!location) throw new Error("Fetch failed: redirect without Location header");
      if (redirects >= MAX_REDIRECTS) throw new Error("Fetch failed: too many redirects");
      let nextUrl: string;
      let nextOrigin: string;
      try {
        const parsed = new URL(location, currentUrl);
        nextUrl = parsed.toString();
        nextOrigin = parsed.origin;
      } catch {
        throw new Error("Fetch failed: invalid redirect URL");
      }
      if (isBlockedUrl(nextUrl)) {
        throw new Error("Fetch blocked: redirected to a private/internal address.");
      }
      if (nextOrigin !== previousOrigin) {
        // Never forward credentials to a different origin on redirect.
        if (baseInit.headers) {
          const cleaned = new Headers(baseInit.headers);
          for (const name of ["authorization", "cookie", "proxy-authorization"]) cleaned.delete(name);
          baseInit.headers = cleaned;
        }
        previousOrigin = nextOrigin;
      }
      try {
        await res.body?.cancel();
      } catch {}
      redirects += 1;
      const method = String(baseInit.method || "GET").toUpperCase();
      if (status === 303 || ((status === 301 || status === 302) && method === "POST")) {
        baseInit.method = "GET";
        delete baseInit.body;
      }
      currentUrl = nextUrl;
    }
    if (res.url && isBlockedUrl(res.url))
      throw new Error("Fetch blocked: redirected to a private/internal address.");
    if (!res.ok) throw new Error("Fetch failed: HTTP " + res.status);
    const contentLength = res.headers.get("content-length");
    if (contentLength && Number(contentLength) > MAX_FETCH_SIZE) {
      try {
        await res.body?.cancel();
      } catch {}
      throw new Error("Fetch blocked: response exceeds 50 MB size limit.");
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = res.body?.getReader();
    if (!reader) return res;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.length;
        if (total > MAX_FETCH_SIZE) {
          try {
            await reader.cancel();
          } catch {}
          throw new Error("Fetch blocked: response exceeds 50 MB size limit.");
        }
        chunks.push(value);
      }
    }
    return new Response(Buffer.concat(chunks.map((c) => new Uint8Array(c))), {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers as unknown as HeadersInit
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface FileInfo {
  data: Buffer;
  mime: string;
  ext: string;
}

/** Load a Buffer/file/URL into bytes and detect its mime/ext. */
export async function getFile(src: unknown): Promise<FileInfo> {
  let data: Buffer;
  if (Buffer.isBuffer(src)) {
    data = src;
  } else if (typeof src === "string" && /^https?:\/\//.test(src)) {
    const res = await fetchUrl(src);
    data = Buffer.from(await res.arrayBuffer());
  } else if (typeof src === "string" && fsExists(src)) {
    data = await fs.promises.readFile(src);
  } else {
    throw new Error("getFile: unsupported source.");
  }
  let type = { mime: "application/octet-stream", ext: "bin" };
  try {
    const detected = await fileTypeFromBuffer(data);
    if (detected && detected.mime && detected.ext) type = { mime: detected.mime, ext: detected.ext };
  } catch {}
  return { data, mime: type.mime, ext: type.ext };
}

export function fsExists(p: string): boolean {
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
}
