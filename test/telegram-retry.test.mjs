import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { TelegramAdapter } from "../dist/cjs/sdk/adapters/telegram.js";

const BOT_INFO = {
  id: 1,
  is_bot: true,
  first_name: "Test",
  username: "test_bot",
  can_join_groups: true,
  can_read_all_group_messages: false,
  supports_inline_queries: false
};

const cleanup = [];
afterEach(async () => {
  while (cleanup.length) {
    try {
      await cleanup.pop()();
    } catch {}
  }
});

async function makeAdapter(opts = {}) {
  const adapter = new TelegramAdapter("telegram:retry", "retry", {
    token: "123456:TEST",
    mode: "webhook",
    botInfo: BOT_INFO,
    ...opts
  });
  await adapter.initialize();
  cleanup.push(() => adapter.destroy());
  return adapter;
}

describe("Telegram auto-retry", () => {
  it("installs grammY auto-retry by default and retries 429 responses", async () => {
    const adapter = await makeAdapter({ autoRetry: { maxRetryAttempts: 2, maxDelaySeconds: 5 } });
    const transformers = adapter.botInstance.api.config.installedTransformers();
    assert.equal(transformers.length, 1);
    let calls = 0;
    const result = await transformers[0](
      async () => {
        calls++;
        if (calls === 1) {
          return {
            ok: false,
            error_code: 429,
            description: "Too Many Requests",
            parameters: { retry_after: 0 }
          };
        }
        return { ok: true, result: { message_id: 42 } };
      },
      "sendMessage",
      { chat_id: 1, text: "hello" }
    );
    assert.equal(calls, 2);
    assert.equal(result.ok, true);
    assert.equal(result.result.message_id, 42);
  });

  it("bounds default retries so persistent failures do not hang forever", async () => {
    const adapter = await makeAdapter();
    const transformer = adapter.botInstance.api.config.installedTransformers()[0];
    let calls = 0;
    const result = await transformer(
      async () => {
        calls++;
        return {
          ok: false,
          error_code: 429,
          description: "Too Many Requests",
          parameters: { retry_after: 0 }
        };
      },
      "sendMessage",
      { chat_id: 1, text: "hello" }
    );
    assert.equal(result.ok, false);
    assert.equal(calls, 4, "1 initial attempt + 3 retries by default");
  });

  it("can be disabled with autoRetry: false", async () => {
    const adapter = await makeAdapter({ autoRetry: false });
    assert.equal(adapter.botInstance.api.config.installedTransformers().length, 0);
  });
});
