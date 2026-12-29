import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { createRequire } from "node:module";
import * as WA from "../dist/cjs/sdk/whatsapp.js";

const require = createRequire(import.meta.url);
const loader = require("../dist/cjs/sdk/loader.js");
const origNeed = loader.need;

const cleanup = [];
afterEach(async () => {
  loader.need = origNeed;
  while (cleanup.length) {
    try {
      cleanup.pop()();
    } catch {}
  }
});

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

function stubBaileys(overrides = {}, helper) {
  const base = {
    normalizeMessageContent: (c) => c,
    generateMessageID: () => "3EB0TESTID",
    generateMessageIDV2: () => "3EB0V2ID",
    getAggregateVotesInPollMessage: ({ message, pollUpdates }) => ({ message, pollUpdates }),
    downloadMediaMessage: async () => Buffer.from("media"),
    downloadContentFromMessage: async () => Readable.from([Buffer.from("streamed")]),
    prepareWAMessageMedia: async (content) => {
      if (content.video) return { videoMessage: content.video };
      if (content.image) return { imageMessage: content.image };
      return {};
    },
    generateWAMessageFromContent: (chat, message, opts) => ({
      key: { id: "GENID", remoteJid: chat },
      message,
      opts
    }),
    proto: { Message: { create: (obj) => ({ ...obj }) } }
  };
  const fake = { ...base, ...overrides };
  loader.need = (id) => {
    if (id === "@whiskeysockets/baileys" || id === "baileys") return fake;
    if (id === "baileys_helper") return helper === undefined ? {} : helper;
    return origNeed(id);
  };
  return fake;
}

function makeSock() {
  const calls = [];
  return {
    calls,
    sendMessage: async (chat, content, opts) => {
      calls.push(["sendMessage", chat, content, opts]);
      return { key: { id: "s1", remoteJid: chat } };
    },
    relayMessage: async (chat, message, opts) => {
      calls.push(["relayMessage", chat, message, opts]);
      return { key: { id: "r1" } };
    },
    sendPresenceUpdate: async (...a) => calls.push(["presence", ...a]),
    rejectCall: async (...a) => {
      calls.push(["rejectCall", ...a]);
      return "rejected";
    },
    readMessages: async (keys) => {
      calls.push(["read", keys]);
      return "read";
    },
    groupParticipantsUpdate: async (chat, users, action) => {
      calls.push(["gpa", chat, users, action]);
      return "ok";
    },
    groupRequestParticipantsUpdate: async (chat, users, action) => {
      calls.push(["grp", chat, users, action]);
      return "ok";
    },
    query: async (q) => {
      calls.push(["query", q]);
      return "qres";
    },
    newsletterMetadata: async (...a) => {
      calls.push(["newsletter", ...a]);
      return { id: "n1" };
    },
    presenceSubscribe: async (jid) => {
      calls.push(["subscribe", jid]);
      return "sub";
    },
    waUploadToServer: async () => "uploaded",
    getName: () => "Group Name",
    ev: new EventEmitter()
  };
}

function b64JSON(data) {
  return JSON.parse(Buffer.from(data, "base64").toString("utf8"));
}

describe("WhatsApp senders", () => {
  it("sends text, forwards, replies and polls through sock.sendMessage", async () => {
    const sock = makeSock();
    await WA.send(sock, "c", "hi");
    await WA.send(sock, "c", { text: "x" }, { key: { id: "q" } });
    await WA.forward(sock, "c", { m: 1 }, false, { extra: 1 });
    await WA.reply(sock, "c", null);
    await WA.sendWithContext(sock, "c", "ctx", { forward: { f: 1 } });
    await WA.sendWithContext(sock, "c", "hi", {
      mentions: ["a@s.whatsapp.net"],
      quoted: { key: { id: "q1" } }
    });
    await WA.sendWithContext(sock, "c", "plain");

    assert.deepEqual(sock.calls[0], ["sendMessage", "c", { text: "hi" }, {}]);
    assert.deepEqual(sock.calls[1], ["sendMessage", "c", { text: "x" }, { quoted: { key: { id: "q" } } }]);
    assert.deepEqual(sock.calls[2], [
      "sendMessage",
      "c",
      { forward: { m: 1 }, forceForward: false, extra: 1 },
      undefined
    ]);
    assert.deepEqual(sock.calls[3][2], { text: "" });
    assert.deepEqual(sock.calls[4][2], { forward: { f: 1 }, forceForward: true });
    const mentionPayload = sock.calls[5][2];
    assert.deepEqual(mentionPayload.contextInfo.mentionedJid, ["a@s.whatsapp.net"]);
    assert.deepEqual(sock.calls[5][3], { quoted: { key: { id: "q1" } } });
    assert.deepEqual(sock.calls[6][2], { text: "plain" });

    await WA.poll(sock, "c", "Q?", ["a", "b", "c"]);
    const poll = sock.calls.at(-1)[2].poll;
    assert.deepEqual(poll.values, ["a", "b", "c"]);
    assert.equal(poll.selectableCount, 1);
    await assert.rejects(WA.poll(sock, "c", "Q?", ["only"]), /at least 2 options/);
    await assert.rejects(WA.poll(sock, "c", "", ["a", "b"]), /at least 2 options/);
    const many = Array.from({ length: 20 }, (_, i) => "o" + i);
    await WA.poll(sock, "c", "big", many);
    assert.equal(sock.calls.at(-1)[2].poll.values.length, 12);
  });

  it("builds ad replies, files, stickers and reactions", async () => {
    const sock = makeSock();
    const ad = WA.adReply({ title: "T", body: "B", url: "https://x", largeThumb: true });
    assert.equal(ad.title, "T");
    assert.equal(ad.renderLargerThumbnail, true);
    assert.equal(ad.mediaType, 1);
    await WA.sendAd(sock, "c", "promo", { title: "T" }, { key: { id: "q" } });
    assert.equal(sock.calls.at(-1)[2].contextInfo.externalAdReply.title, "T");

    await WA.file(sock, "c", "https://cdn.test/pic.jpg", "pic.jpg", "caption");
    assert.deepEqual(sock.calls.at(-1)[2], {
      image: { url: "https://cdn.test/pic.jpg" },
      caption: "caption"
    });
    await WA.file(sock, "c", Buffer.from("audio"), "song.mp3");
    assert.equal(sock.calls.at(-1)[2].audio.toString(), "audio");
    assert.equal(sock.calls.at(-1)[2].mimetype, "audio/mpeg");
    await WA.file(sock, "c", "https://cdn.test/download", "song.mp3");
    assert.deepEqual(sock.calls.at(-1)[2].audio, { url: "https://cdn.test/download" });
    assert.equal(sock.calls.at(-1)[2].mimetype, "audio/mpeg");
    assert.equal(sock.calls.at(-1)[2].audio.mimetype, undefined);
    await WA.file(sock, "c", "https://cdn.test/download", "clip.mp4");
    assert.deepEqual(sock.calls.at(-1)[2].video, { url: "https://cdn.test/download" });
    await WA.file(sock, "c", Buffer.from("doc"), "notes.txt", "cap");
    assert.equal(sock.calls.at(-1)[2].fileName, "notes.txt");
    await WA.file(sock, "c", "https://cdn.test/clip.mp4");
    assert.ok(sock.calls.at(-1)[2].video);

    await WA.sticker(sock, "c", Buffer.from("img"), undefined, { raw: true });
    assert.equal(sock.calls.at(-1)[2].sticker.toString(), "img");
    await WA.react(sock, "c", { id: "k" }, "👍👍👍👍👍👍👍👍👍👍");
    assert.equal(sock.calls.at(-1)[2].react.text.length, 8);

    await WA.typing(sock, "c", "composing", 0);
    assert.deepEqual(sock.calls.at(-1), ["presence", "composing", "c"]);
    await WA.typing(sock, "c", "composing", 10);
    assert.deepEqual(sock.calls.at(-2), ["presence", "composing", "c"]);
    assert.deepEqual(sock.calls.at(-1), ["presence", "paused", "c"]);
  });

  it("normalizes interactive buttons for all input shapes", () => {
    assert.deepEqual(WA.quick(1, "Yes"), { id: "1", text: "Yes" });
    assert.deepEqual(WA.url("https://x", "Site"), { url: "https://x", text: "Site" });
    assert.deepEqual(WA.copy("CODE", "Copy"), { copy: "CODE", text: "Copy" });
    assert.deepEqual(WA.call("+1 (555) 010-9999", "Call"), { call: "+1 (555) 010-9999", text: "Call" });
    assert.deepEqual(WA.section("Rows", [[1, "One", "desc"], { id: 2, title: "Two" }]), {
      title: "Rows",
      rows: [
        { id: "1", title: "One", description: "desc" },
        { id: 2, title: "Two" }
      ]
    });
    assert.deepEqual(WA.menu("Menu", []), { text: "Menu", sections: [] });

    assert.equal(WA.normInteractive(["a", "A"]).name, "quick_reply");
    assert.equal(WA.normInteractive([1, "B"]).name, "quick_reply");
    const raw = WA.normInteractive({ name: "cta_url", buttonParamsJson: { url: "https://x" } });
    assert.equal(raw.buttonParamsJson, '{"url":"https://x"}');
    assert.equal(
      WA.normInteractive({ name: "cta_url", buttonParamsJson: '{"url":"x"}' }).buttonParamsJson,
      '{"url":"x"}'
    );
    const sel = WA.normInteractive({ text: "Pick", sections: [{ title: "S", rows: [] }] });
    assert.equal(sel.name, "single_select");
    assert.equal(sel.buttonParamsJson, '{"title":"Pick","sections":[{"title":"S","rows":[]}]}');
    const rows = WA.normInteractive({ label: "Rows", rows: [[1, "One"], { id: 2, title: "Two" }] });
    assert.equal(rows.name, "single_select");
    const parsedRows = JSON.parse(rows.buttonParamsJson);
    assert.equal(parsedRows.sections[0].rows[0].id, "1");
    assert.equal(parsedRows.sections[0].rows[1].title, "Two");
    assert.equal(WA.normInteractive({ text: "Go", url: "https://x" }).name, "cta_url");
    const callBtn = WA.normInteractive({ text: "Call", call: "+1 555-0100" });
    assert.equal(callBtn.name, "cta_call");
    assert.match(callBtn.buttonParamsJson, /5550100/);
    assert.equal(WA.normInteractive({ text: "Copy", copy: "ABC" }).name, "cta_copy");
    const plain = WA.normInteractive({ text: "Yes", id: "yes" });
    assert.equal(plain.name, "quick_reply");
    assert.equal(JSON.parse(plain.buttonParamsJson).id, "yes");
    assert.equal(WA.normInteractive({}).name, "quick_reply");
  });

  it("sends native interactive and list button payloads through sendMessage", async () => {
    const sock = makeSock();
    const sent = await WA.buttons(
      sock,
      "c",
      "Choose",
      Array.from({ length: 12 }, (_, i) => WA.quick("b" + i, "B" + i)),
      "footer",
      { key: { id: "q" } }
    );
    assert.equal(sent.key.id, "s1");
    const call = sock.calls.at(-1);
    assert.equal(call[0], "sendMessage");
    assert.equal(call[1], "c");
    assert.equal(call[2].interactive.body, "Choose");
    assert.equal(call[2].interactive.footer, "footer");
    assert.equal(call[2].interactive.nativeFlow.buttons.length, 10);
    assert.deepEqual(call[2].interactive.nativeFlow.buttons[0], {
      type: "quick_reply",
      id: "b0",
      text: "B0"
    });
    assert.deepEqual(call[3], { quoted: { key: { id: "q" } } });

    await assert.rejects(WA.buttons(sock, "c", "none", []), /at least 1 button/);

    // List message for selects/rows (the only select UI WhatsApp shows everywhere).
    await WA.buttons(sock, "c", "Pick", [
      WA.quick("confirm", "Confirm"),
      WA.section("Colours", [["red", "Red", "Warm"]])
    ]);
    const listCall = sock.calls.at(-1);
    assert.equal(listCall[0], "sendMessage");
    assert.equal(listCall[2].list.body, "Pick");
    assert.equal(listCall[2].list.buttonText, "Choose an option");
    assert.equal(listCall[2].list.sections[0].title, "Colours");
    assert.deepEqual(listCall[2].list.sections[0].rows[0], {
      id: "red",
      title: "Red",
      description: "Warm"
    });
    assert.deepEqual(listCall[2].list.sections[1].rows[0], { id: "confirm", title: "Confirm" });

    // Mixed quick + CTA keeps quick replies native and puts links in the body.
    await WA.buttons(sock, "c", "Links", [WA.quick("a", "A"), WA.url("https://x.test", "Docs")]);
    const mixed = sock.calls.at(-1)[2].interactive;
    assert.match(mixed.body, /Links\nDocs: https:\/\/x\.test/);
    assert.deepEqual(mixed.nativeFlow.buttons, [{ type: "quick_reply", id: "a", text: "A" }]);

    // Media headers are passed to Baileys as interactive header options.
    await WA.buttons(sock, "c", "pic", [WA.quick("a", "A")], undefined, undefined, {
      image: Buffer.from("img"),
      title: "Title"
    });
    const mediaHeader = sock.calls.at(-1)[2].interactive.header;
    assert.equal(mediaHeader.title, "Title");
    assert.equal(mediaHeader.image.toString(), "img");

    await WA.buttons(sock, "c", "loc", [WA.quick("a", "A")], undefined, undefined, {
      location: { lat: 1.5, lng: 2.5 },
      title: "Where"
    });
    const locHeader = sock.calls.at(-1)[2].interactive.header;
    assert.equal(locHeader.location.degreesLatitude, 1.5);
    assert.equal(locHeader.location.degreesLongitude, 2.5);

    await assert.rejects(
      WA.buttons(sock, "c", "bad", [WA.quick("a", "A")], undefined, undefined, { title: "x" }),
      /needs \{ image \} or \{ video \}/
    );

    await WA.flow(sock, "c", "flow", [WA.quick("f", "F")]);
    assert.ok(sock.calls.at(-1)[2].interactive.nativeFlow.buttons.length);

    await WA.sendIAMessage(sock, "c", [WA.quick("v", "V")], undefined, {
      content: "watch",
      header: "Clip",
      media: { filename: "clip.mp4" },
      gif: true
    });
    assert.equal(sock.calls.at(-1)[2].interactive.header.video.filename, "clip.mp4");
    await WA.sendIAMessage(sock, "c", [WA.quick("i", "I")], undefined, {
      content: "look",
      media: "https://cdn.test/pic.png"
    });
    assert.deepEqual(sock.calls.at(-1)[2].interactive.header.image, {
      url: "https://cdn.test/pic.png"
    });
  });
});

describe("WhatsApp content helpers", () => {
  it("normalizeContent uses baileys and falls back to unwrapping wrappers", () => {
    stubBaileys({ normalizeMessageContent: (c) => (c.ephemeralMessage ? c.ephemeralMessage.message : c) });
    assert.deepEqual(WA.normalizeContent({ ephemeralMessage: { message: { text: "hi" } } }), { text: "hi" });

    loader.need = (id) => {
      if (id === "baileys" || id === "@whiskeysockets/baileys") throw new Error("missing");
      return origNeed(id);
    };
    const wrapped = { viewOnceMessageV2: { message: { editedMessage: { message: { text: "x" } } } } };
    assert.deepEqual(WA.normalizeContent(wrapped), { text: "x" });
    assert.equal(WA.normalizeContent(null), null);
  });

  it("tap extracts button, list and native-flow selections", () => {
    assert.equal(WA.tap({ message: { buttonsResponseMessage: { selectedButtonId: "b1" } } }), "b1");
    assert.equal(WA.tap({ templateButtonReplyMessage: { selectedId: "t1" } }), "t1");
    assert.equal(WA.tap({ listResponseMessage: { singleSelectReply: { selectedRowId: "r1" } } }), "r1");
    const flow = (name, params) => ({
      interactiveResponseMessage: { nativeFlowResponseMessage: { name, paramsJson: JSON.stringify(params) } }
    });
    assert.equal(WA.tap(flow("quick_reply", { id: "x" })), "x");
    assert.equal(WA.tap(flow("single_select", { row_id: "r" })), "r");
    assert.equal(WA.tap(flow("custom_flow", { id: "x" })), null);
    assert.equal(
      WA.tap({
        interactiveResponseMessage: { nativeFlowResponseMessage: { name: "quick_reply", paramsJson: "{bad" } }
      }),
      null
    );
    assert.equal(WA.tap({}), null);
    assert.equal(WA.tap(null), null);
  });

  it("mention, forwardInfo and tallyPoll", () => {
    assert.deepEqual(WA.mention("hi @12345678 and @12345678 @999999999"), [
      "12345678@s.whatsapp.net",
      "999999999@s.whatsapp.net"
    ]);
    assert.deepEqual(WA.mention("no mentions"), []);

    assert.deepEqual(WA.forwardInfo({ isForwarded: true, forwardScore: 3 }), { forwarded: true, score: 3 });
    assert.deepEqual(WA.forwardInfo({ message: { isForwarded: false, forwardScore: 0 } }), {
      forwarded: false,
      score: 0
    });
    assert.deepEqual(WA.forwardInfo({ msg: { contextInfo: { forwardingScore: 2 } } }), {
      forwarded: true,
      score: 2
    });
    assert.deepEqual(WA.forwardInfo({ message: { imageMessage: { contextInfo: { isForwarded: true } } } }), {
      forwarded: true,
      score: 0
    });
    assert.deepEqual(WA.forwardInfo({ imageMessage: { contextInfo: { forwardingScore: 1 } } }), {
      forwarded: true,
      score: 1
    });
    assert.deepEqual(WA.forwardInfo({}), { forwarded: false, score: 0 });

    const calls = [];
    stubBaileys({
      getAggregateVotesInPollMessage: (args) => {
        calls.push(args);
        return { tally: true };
      }
    });
    assert.deepEqual(WA.tallyPoll({ message: { pollCreationMessage: {} }, key: { id: "k" } }, [{ up: 1 }]), {
      tally: true
    });
    assert.deepEqual(calls[0].message, { pollCreationMessage: {} });
    WA.tallyPoll({ pollCreationMessage: {} }, []);
    assert.deepEqual(calls[1].message, { pollCreationMessage: {} });

    stubBaileys({ getAggregateVotesInPollMessage: undefined });
    assert.throws(() => WA.tallyPoll({}, []), /cannot aggregate poll votes/);
  });
});

describe("WhatsApp utility helpers", () => {
  it("broadcast reports per-recipient results", async () => {
    const sock = makeSock();
    sock.sendMessage = async (chat, content) => {
      if (chat === "bad") throw new Error("blocked");
      sock.calls.push(["sendMessage", chat, content]);
      return {};
    };
    const results = await WA.broadcast(
      sock,
      ["good", "bad", "fn"],
      (jid) => (jid === "fn" ? { text: "fn-msg" } : "hello"),
      0
    );
    assert.equal(results.length, 3);
    assert.equal(results[0].ok, true);
    assert.equal(results[1].ok, false);
    assert.match(results[1].error, /blocked/);
    assert.equal(results[2].ok, true);
    assert.deepEqual(sock.calls.at(-1)[2], { text: "fn-msg" });
  });

  it("groupAdmin, groupApprove, markRead and presenceSubscribe", async () => {
    const sock = makeSock();
    await assert.rejects(WA.groupAdmin(sock, "g", "promote", []), /at least 1 user/);
    await WA.groupAdmin(sock, "g", "promote", ["u1", "u2"]);
    assert.deepEqual(sock.calls.at(-1), ["gpa", "g", ["u1", "u2"], "promote"]);

    await assert.rejects(WA.groupApprove(sock, "g", []), /at least 1 user/);
    await WA.groupApprove(sock, "g", "u1");
    assert.deepEqual(sock.calls.at(-1), ["grp", "g", ["u1"], "approve"]);
    await WA.groupApprove(sock, "g", ["u2"], false);
    assert.deepEqual(sock.calls.at(-1), ["grp", "g", ["u2"], "reject"]);

    const legacySock = { ...sock, groupRequestParticipantsUpdate: undefined };
    await WA.groupApprove(legacySock, "g", "u3");
    assert.deepEqual(sock.calls.at(-1), ["gpa", "g", ["u3"], "add"]);
    await WA.groupApprove(legacySock, "g", "u3", false);
    assert.deepEqual(sock.calls.at(-1), ["gpa", "g", ["u3"], "remove"]);

    assert.equal(await WA.markRead(sock), null);
    assert.equal(await WA.markRead(sock, [], null), null);
    await WA.markRead(sock, ["k1", ["k2"]], "k3");
    assert.deepEqual(sock.calls.at(-1), ["read", ["k1", ["k2"], "k3"]]);
    assert.equal(await WA.markRead({}, "k1"), null);

    assert.equal(await WA.presenceSubscribe(sock, "jid"), "sub");
    assert.equal(await WA.presenceSubscribe({}, "jid"), null);
    await WA.delay(1);
  });

  it("watchPoll aggregates updates and keeps a single listener", async () => {
    stubBaileys({ getAggregateVotesInPollMessage: ({ pollUpdates }) => ({ votes: pollUpdates }) });
    const sock = makeSock();
    const seen = [];
    WA.watchPoll(
      sock,
      async () => ({ message: { pollCreationMessage: {} } }),
      (key, tally, updates) => seen.push([key, tally, updates])
    );
    WA.watchPoll(
      sock,
      async () => null,
      () => {}
    );
    WA.watchPoll(
      sock,
      async () => ({ message: {} }),
      () => {
        throw new Error("handler boom");
      }
    );
    assert.equal(sock.ev.listenerCount("messages.update"), 1);
    sock.ev.emit("messages.update", [
      { key: { id: "k1" }, update: {} },
      { key: { id: "k2" }, update: { pollUpdates: [{ up: 1 }] } }
    ]);
    await tick(15);
    assert.equal(seen.length, 1);
    assert.deepEqual(seen[0][0], { id: "k2" });
    assert.deepEqual(seen[0][1], { votes: [{ up: 1 }] });
  });

  it("watchCalls only forwards offers", () => {
    const sock = makeSock();
    const offers = [];
    WA.watchCalls(sock, (c) => offers.push(c));
    sock.ev.emit("call", [{ status: "ringing" }, { status: "offer", id: 2 }]);
    assert.equal(offers.length, 1);
    assert.equal(offers[0].id, 2);
  });

  it("download handles message wrappers and stream fallback", async () => {
    const calls = [];
    stubBaileys({
      downloadMediaMessage: async (...args) => {
        calls.push(args);
        if (args[0].fail) return null;
        if (args[0].bytes) return new Uint8Array(Buffer.from("u8"));
        return Buffer.from("buf");
      }
    });
    assert.equal((await WA.download({ message: { imageMessage: { x: 0 } } }, "image")).toString(), "buf");
    assert.equal((await WA.download({ m: 1 }, "image")).toString(), "streamed");

    const wrapped = { message: { imageMessage: { x: 1 } } };
    assert.equal((await WA.download(wrapped, "image")).toString(), "buf");
    const sock = { updateMediaMessage: async () => {} };
    assert.equal((await WA.download(wrapped, "image", sock)).toString(), "buf");
    assert.equal(typeof calls.at(-1)[3], "object");
    assert.equal(typeof calls.at(-1)[3].reuploadRequest, "function");

    const inner = { imageMessage: { y: 2 } };
    assert.equal((await WA.download(inner, "image")).toString(), "buf");
    assert.equal((await WA.download(inner, "image", sock)).toString(), "buf");

    assert.equal(
      (await WA.download({ message: { imageMessage: {} }, bytes: true }, "image")).toString(),
      "u8"
    );

    const streamed = await WA.download({ fail: true }, "image");
    assert.equal(streamed.toString(), "streamed");
  });

  it("media, rejectCall and deleteMessage", async () => {
    const sock = makeSock();
    await WA.media(sock, "c", Buffer.from("a"), "audio");
    assert.equal(sock.calls.at(-1)[2].ptt, true);
    assert.equal(sock.calls.at(-1)[2].mimetype, "audio/mpeg");
    await WA.media(sock, "c", Buffer.from("a"), "audio", undefined, { ptt: false, mimetype: "audio/ogg" });
    assert.equal(sock.calls.at(-1)[2].ptt, false);
    assert.equal(sock.calls.at(-1)[2].mimetype, "audio/ogg");
    await WA.media(sock, "c", Buffer.from("i"), "image");
    assert.equal(sock.calls.at(-1)[2].image.toString(), "i");

    assert.equal(await WA.rejectCall(sock, "id1", "from1"), "rejected");
    await WA.deleteMessage(sock, "c", "m1");
    assert.deepEqual(sock.calls.at(-1)[2], { delete: { remoteJid: "c", fromMe: true, id: "m1" } });
    const key = { remoteJid: "c", id: "m2", fromMe: false };
    await WA.deleteMessage(sock, "c", key);
    assert.deepEqual(sock.calls.at(-1)[2], { delete: key });
  });
});

describe("WhatsApp rich messages", () => {
  it("builds rich context, message context and ids", () => {
    const ctx = WA.richContextInfo({ key: { id: "q1", remoteJid: "c" }, message: { text: "x" } }, "bot@bot");
    assert.equal(ctx.stanzaId, "q1");
    assert.equal(ctx.participant, "c");
    assert.deepEqual(ctx.quotedMessage, { text: "x" });
    assert.equal(ctx.forwardingScore, 2);
    assert.equal(ctx.forwardedAiBotMessageInfo.botJid, "bot@bot");
    assert.equal(WA.richContextInfo({ key: { id: "q2", participant: "p" } }).participant, "p");
    assert.equal(WA.richContextInfo().forwardOrigin, 4);

    const mc = WA.richMessageContext("resp-1", "disclaimer");
    assert.equal(mc.botMetadata.botResponseId, "resp-1");
    assert.equal(mc.botMetadata.messageDisclaimerText, "disclaimer");
    assert.equal(mc.messageSecret.length, 32);
    assert.equal(mc.deviceListMetadataVersion, 2);

    stubBaileys();
    assert.equal(WA.richMessageId(), "3EB0V2ID");
    stubBaileys({ generateMessageIDV2: undefined });
    assert.equal(WA.richMessageId(), "3EB0TESTID");
    loader.need = (id) => {
      if (id === "baileys" || id === "@whiskeysockets/baileys") throw new Error("missing");
      return origNeed(id);
    };
    assert.match(WA.richMessageId(), /^3EB0[0-9A-F]{16}$/);
  });

  it("sendHtml relays an HTML response with context", async () => {
    stubBaileys();
    const sock = makeSock();
    const sent = await WA.sendHtml(sock, "c", {
      id: "card",
      title: "Hello",
      html: "<b>Hi</b>",
      source: "docs",
      quoted: { key: { id: "q1", remoteJid: "c" } },
      botJid: "b@bot"
    });
    assert.equal(sent.key.remoteJid, "c");
    const payload = sock.calls.at(-1)[2].botForwardedMessage.message.richResponseMessage;
    assert.equal(payload.submessages[0].messageText, "Hello");
    const decoded = b64JSON(payload.unifiedResponse.data);
    assert.equal(decoded.sections[0].view_model.primitive.payload, "<b>Hi</b>");
    assert.deepEqual(decoded.sections[0].view_model.primitive.trusted_sources, ["docs"]);
    assert.equal(payload.contextInfo.stanzaId, "q1");
    assert.equal(payload.contextInfo.forwardedAiBotMessageInfo.botJid, "b@bot");
  });

  it("sendRichResponse renders text, code and table blocks", async () => {
    stubBaileys();
    const sock = makeSock();
    await assert.rejects(WA.sendRichResponse(sock, "c", []), /at least 1 block/);
    await WA.sendRichResponse(
      sock,
      "c",
      [
        { text: "Intro" },
        { language: "js", code: "const a = 1;" },
        {
          code: [
            { highlightType: 2, codeContent: "get" },
            { highlightType: 99, codeContent: "x" }
          ]
        },
        { title: "Rows", table: [{ isHeading: true, items: ["A", "B"] }, { items: ["1", "2"] }] },
        { table: { headers: ["H1"], rows: [["v1", "v2"]] } }
      ],
      { disclaimerText: "AI", quoted: { key: { id: "q" } } }
    );
    const payload = sock.calls.at(-1)[2].botForwardedMessage.message.richResponseMessage;
    assert.equal(payload.submessages.length, 4);
    const decoded = b64JSON(payload.unifiedResponse.data);
    assert.equal(decoded.sections.length, 5);
    assert.equal(decoded.sections[0].view_model.primitive.text, "Intro");
    assert.equal(decoded.sections[1].view_model.primitive.language, "js");
    assert.deepEqual(decoded.sections[2].view_model.primitive.code_blocks, [
      { content: "get", type: "METHOD" },
      { content: "x", type: "DEFAULT" }
    ]);
    const rows1 = decoded.sections[3].view_model.primitive.rows;
    assert.equal(rows1[0].is_header, true);
    assert.deepEqual(rows1[0].cells, ["A", "B"]);
    const rows2 = decoded.sections[4].view_model.primitive.rows;
    assert.deepEqual(rows2[0].cells, ["H1", ""]);
    assert.deepEqual(rows2[1].cells, ["v1", "v2"]);
    assert.equal(sock.calls.at(-1)[2].messageContextInfo.botMetadata.messageDisclaimerText, "AI");
  });

  it("sendMetaMsg renders title, blocks and footer", async () => {
    stubBaileys();
    const sock = makeSock();
    await assert.rejects(WA.sendMetaMsg(sock, "c", []), /at least 1 block/);
    await WA.sendMetaMsg(
      sock,
      "c",
      [
        { text: "Body" },
        { code: "x = 1", language: "py" },
        { table: { title: "T", headers: ["A", "B"], rows: [["1"]] } }
      ],
      { title: "Header", footer: "Footer", quoted: { key: { id: "q" } } }
    );
    const payload = sock.calls.at(-1)[2].botForwardedMessage.message.richResponseMessage;
    const decoded = b64JSON(payload.unifiedResponse.data);
    assert.equal(decoded.sections.length, 5);
    assert.equal(decoded.sections[0].view_model.primitive.text, "Header");
    assert.equal(decoded.sections[1].view_model.primitive.text, "Body");
    assert.equal(decoded.sections[2].view_model.primitive.language, "py");
    assert.deepEqual(decoded.sections[3].view_model.primitive.rows[1].cells, ["1", ""]);
    assert.equal(decoded.sections[4].view_model.primitive.text, "Footer");
  });

  it("carousel validates cards and builds slides", async () => {
    stubBaileys();
    const sock = makeSock();
    await assert.rejects(WA.carousel(sock, "c", []), /at least 1 card/);
    await assert.rejects(
      WA.carousel(
        sock,
        "c",
        Array.from({ length: 11 }, () => ({ image: "x" }))
      ),
      /max 10 cards/
    );
    await assert.rejects(WA.carousel(sock, "c", [{ title: "No media" }]), /needs an image or video/);

    const sent = await WA.carousel(
      sock,
      "123@g.us",
      [
        {
          image: "https://cdn.test/a.png",
          title: "Card 1",
          body: "Body",
          footer: "Foot",
          buttons: [WA.quick("b1", "B1"), { name: "cta_url", buttonParamsJson: { url: "https://x" } }]
        }
      ],
      { text: "Top text", title: "Top", footer: "Bottom", quoted: { key: { id: "q" } } }
    );
    assert.equal(sent.key.id, "r1");
    const [chat, message, opts] = sock.calls.at(-1).slice(1);
    assert.equal(chat, "123@g.us");
    assert.equal(opts.messageId, "GENID");
    assert.equal(opts.additionalNodes.length, 1);
    const interactive = message.interactiveMessage;
    assert.equal(interactive.body.text, "Top text");
    assert.equal(interactive.header.title, "Top");
    assert.equal(interactive.footer.text, "Bottom");
    const card = interactive.carouselMessage.cards[0];
    assert.equal(card.header.hasMediaAttachment, true);
    assert.equal(card.nativeFlowMessage.buttons.length, 2);
    assert.equal(typeof card.nativeFlowMessage.buttons[1].buttonParamsJson, "string");

    await WA.carousel(sock, "dm", [{ video: Buffer.from("v") }]);
    assert.equal(sock.calls.at(-1)[3].additionalNodes.length, 2);
  });

  it("groupInvite, newsletterQuery and fallbacks", async () => {
    stubBaileys();
    const sock = makeSock();
    const msg = await WA.groupInvite(sock, "p1", "g1", "CODE");
    assert.equal(msg.key.id, "r1");
    const relayed = sock.calls.at(-1)[2].groupInviteMessage;
    assert.equal(relayed.groupName, "Group Name");
    assert.equal(relayed.inviteCode, "CODE");
    assert.match(relayed.caption, /Invitation/);

    const noNameSock = makeSock();
    noNameSock.getName = undefined;
    await WA.groupInvite(noNameSock, "p1", "g1", "C2", 123, "Named", "Come");
    assert.equal(noNameSock.calls.at(-1)[2].groupInviteMessage.groupName, "Named");
    assert.equal(noNameSock.calls.at(-1)[2].groupInviteMessage.inviteTtl, 123);

    stubBaileys({ generateMessageID: undefined });
    await WA.groupInvite(sock, "p1", "g1", "C3", undefined, "G");
    assert.match(sock.calls.at(-1)[3].messageId, /^3EB0/);

    assert.deepEqual(await WA.newsletterQuery(sock, "jid", "n1"), { id: "n1" });
    const nullSock = makeSock();
    nullSock.newsletterMetadata = async () => null;
    assert.equal(await WA.newsletterQuery(nullSock, "jid", "n2"), "qres");
    const errSock = makeSock();
    errSock.newsletterMetadata = async () => {
      throw new Error("boom");
    };
    errSock.query = async () => Promise.reject(new Error("query fail"));
    assert.equal(await WA.newsletterQuery(errSock, "jid", "n3"), null);
  });
});
