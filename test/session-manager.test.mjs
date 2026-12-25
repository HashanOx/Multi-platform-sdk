import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createSessionManager } from "../dist/cjs/sdk/session-manager.js";

const testDir = "./.test-sessions";

afterEach(() => {
  try { fs.rmSync(testDir, { recursive: true, force: true }); } catch {}
});

describe("SessionManager", () => {
  it("creates sessions with same ID on different platforms", async () => {
    const mgr = createSessionManager({ dir: testDir });
    const wa = await mgr.add({ platform: "whatsapp", accountId: "account1", token: "wa-token" });
    const tg = await mgr.add({ platform: "telegram", accountId: "account1", token: "tg-token" });
    const dc = await mgr.add({ platform: "discord", accountId: "account1", token: "dc-token" });

    assert.equal(mgr.getStatus("whatsapp:account1"), "stopped");
    assert.equal(mgr.getStatus("telegram:account1"), "stopped");
    assert.equal(mgr.getStatus("discord:account1"), "stopped");
    assert.ok(mgr.getSession("whatsapp:account1") === wa);
    assert.ok(mgr.getSession("telegram:account1") === tg);
    assert.ok(mgr.getSession("discord:account1") === dc);

    const ids = mgr.listSessions().map((s) => s.sessionId);
    assert.ok(ids.includes("whatsapp:account1"));
    assert.ok(ids.includes("telegram:account1"));
    assert.ok(ids.includes("discord:account1"));

    await mgr.destroyAll();
  });

  it("rejects duplicate sessions on the same platform", async () => {
    const mgr = createSessionManager({ dir: testDir });
    await mgr.add({ platform: "whatsapp", accountId: "dup", token: "x" });
    await assert.rejects(
      mgr.add({ platform: "whatsapp", accountId: "dup", token: "x" }),
      /already exists/
    );
    await mgr.destroyAll();
  });

  it("rejects invalid account IDs", async () => {
    const mgr = createSessionManager({ dir: testDir });
    await assert.rejects(
      mgr.add({ platform: "whatsapp", accountId: "", token: "x" }),
      /Invalid account ID/
    );
    await assert.rejects(
      mgr.add({ platform: "whatsapp", accountId: "bad/id", token: "x" }),
      /Invalid account ID/
    );
    await mgr.destroyAll();
  });

  it("isolates session directories per platform and account", async () => {
    const mgr = createSessionManager({ dir: testDir });
    await mgr.add({ platform: "whatsapp", accountId: "iso1", token: "x" });
    await mgr.add({ platform: "telegram", accountId: "iso1", token: "x" });

    const waPath = path.join(testDir, "whatsapp", "iso1");
    const tgPath = path.join(testDir, "telegram", "iso1");
    assert.ok(fs.existsSync(waPath));
    assert.ok(fs.existsSync(tgPath));
    assert.notEqual(waPath, tgPath);

    await mgr.destroyAll();
  });

  it("lists sessions and gets status", async () => {
    const mgr = createSessionManager({ dir: testDir });
    await mgr.add({ platform: "discord", accountId: "list1", token: "x" });
    const list = mgr.listSessions();
    assert.equal(list.length, 1);
    assert.equal(list[0].sessionId, "discord:list1");
    assert.equal(list[0].platform, "discord");
    assert.equal(mgr.getStatus("discord:list1"), "stopped");
    await mgr.destroyAll();
  });

  it("stops and destroys individual sessions", async () => {
    const mgr = createSessionManager({ dir: testDir });
    await mgr.add({ platform: "whatsapp", accountId: "stop1", token: "x" });
    assert.equal(mgr.getStatus("whatsapp:stop1"), "stopped");

    const stopped = await mgr.stop("whatsapp:stop1");
    assert.equal(stopped, true);
    assert.equal(mgr.getStatus("whatsapp:stop1"), "stopped");

    const destroyed = await mgr.destroy("whatsapp:stop1");
    assert.equal(destroyed, true);
    assert.equal(mgr.getSession("whatsapp:stop1"), null);

    const notFound = await mgr.destroy("whatsapp:stop1");
    assert.equal(notFound, false);
    await mgr.destroyAll();
  });

  it("stops all sessions", async () => {
    const mgr = createSessionManager({ dir: testDir });
    await mgr.add({ platform: "whatsapp", accountId: "a1", token: "x" });
    await mgr.add({ platform: "telegram", accountId: "a2", token: "x" });
    await mgr.stopAll();
    assert.equal(mgr.getStatus("whatsapp:a1"), "stopped");
    assert.equal(mgr.getStatus("telegram:a2"), "stopped");
    await mgr.destroyAll();
  });

  it("qualifySessionId and parseSessionId work", async () => {
    const { qualifySessionId, parseSessionId } = await import("../dist/cjs/sdk/session-types.js");
    assert.equal(qualifySessionId("whatsapp", "acct"), "whatsapp:acct");
    assert.equal(qualifySessionId("telegram", "acct"), "telegram:acct");
    assert.equal(qualifySessionId("discord", "acct"), "discord:acct");

    const p1 = parseSessionId("whatsapp:acct");
    assert.ok(p1);
    assert.equal(p1.platform, "whatsapp");
    assert.equal(p1.accountId, "acct");

    const p2 = parseSessionId("invalid");
    assert.equal(p2, null);
  });

  it("validateAccountId rejects unsafe IDs", async () => {
    const { validateAccountId } = await import("../dist/cjs/sdk/session-types.js");
    assert.equal(validateAccountId("account1"), true);
    assert.equal(validateAccountId("my-account_1"), true);
    assert.equal(validateAccountId(""), false);
    assert.equal(validateAccountId("bad/id"), false);
    assert.equal(validateAccountId("../escape"), false);
  });
});
