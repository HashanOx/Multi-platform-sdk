"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DcVoice = exports.DiscordVoice = void 0;
const node_events_1 = require("node:events");
const loader_js_1 = require("../sdk/loader.js");
function dv() {
    return (0, loader_js_1.need)("@discordjs/voice");
}
class DiscordVoice extends node_events_1.EventEmitter {
    conn = null;
    fail(err) {
        if (this.listenerCount("error") > 0) {
            try {
                this.emit("error", err);
            }
            catch { }
            return;
        }
        try {
            console.error("[SDK]", err);
        }
        catch { }
    }
    player = null;
    silenced = false;
    guildId = null;
    join(opts) {
        if (!opts.channelId || !opts.guildId || !opts.adapterCreator) {
            throw new Error("join needs { channelId, guildId, adapterCreator }.");
        }
        const { joinVoiceChannel, createAudioPlayer, NoSubscriberBehavior, AudioPlayerStatus, VoiceConnectionStatus, entersState } = dv();
        this.leave(true);
        this.guildId = opts.guildId;
        this.conn = joinVoiceChannel({
            channelId: opts.channelId,
            guildId: opts.guildId,
            adapterCreator: opts.adapterCreator,
            selfDeaf: opts.selfDeaf !== false,
            selfMute: !!opts.selfMute
        });
        this.conn.on("error", (err) => this.fail(err));
        try {
            const c = this.conn;
            if (c && VoiceConnectionStatus && entersState) {
                c.on(VoiceConnectionStatus.Disconnected, async () => {
                    try {
                        await Promise.race([
                            entersState(c, VoiceConnectionStatus.Signalling, 5000),
                            entersState(c, VoiceConnectionStatus.Connecting, 5000)
                        ]);
                    }
                    catch {
                        try {
                            c.destroy();
                        }
                        catch { }
                        if (this.conn === c) {
                            this.conn = null;
                            try {
                                this.player?.stop?.();
                            }
                            catch { }
                            this.player = null;
                        }
                        this.emit("disconnected");
                    }
                });
            }
        }
        catch { }
        this.player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Play } });
        this.player.on(AudioPlayerStatus.Idle, () => this.emit("idle"));
        this.player.on("error", (err) => this.fail(err));
        this.conn.subscribe(this.player);
        this.silenced = false;
        try {
            const c = this.conn;
            if (c && entersState && VoiceConnectionStatus) {
                entersState(c, VoiceConnectionStatus.Ready, 10000)
                    .then(() => {
                    this.emit("connected");
                })
                    .catch((err) => {
                    this.fail(err);
                });
            }
            else {
                this.emit("connected");
            }
        }
        catch {
            this.emit("connected");
        }
        return this;
    }
    play(source, opts) {
        if (!this.player)
            throw new Error("Join a voice channel first.");
        const { createAudioResource, entersState, AudioPlayerStatus } = dv();
        this.player.play(createAudioResource(source, opts || {}));
        if (this.silenced) {
            this.silenced = false;
            this.emit("silent", false);
        }
        try {
            const p = this.player;
            if (p && entersState && AudioPlayerStatus) {
                entersState(p, AudioPlayerStatus.Playing, 10000)
                    .then(() => {
                    this.emit("playing");
                })
                    .catch((err) => {
                    this.fail(err);
                });
            }
            else {
                this.emit("playing");
            }
        }
        catch {
            this.emit("playing");
        }
        return this;
    }
    stop() {
        try {
            if (this.player)
                this.player.stop();
        }
        catch { }
        this.emit("stopped");
        return this;
    }
    async silent(value) {
        if (!this.player)
            return this.silenced;
        const next = value === undefined ? !this.silenced : !!value;
        if (next === this.silenced)
            return this.silenced;
        this.silenced = next;
        try {
            if (next)
                this.player.pause();
            else
                this.player.unpause();
        }
        catch (e) {
            this.silenced = !next;
            throw e;
        }
        this.emit("silent", this.silenced);
        return this.silenced;
    }
    get isSilenced() {
        return this.silenced;
    }
    get joined() {
        if (this.conn)
            return true;
        try {
            const { getVoiceConnection } = dv();
            if (getVoiceConnection && this.guildId)
                return !!getVoiceConnection(this.guildId);
        }
        catch { }
        return false;
    }
    leave(quiet) {
        try {
            if (this.player)
                this.player.stop(true);
        }
        catch { }
        try {
            if (this.conn)
                this.conn.destroy();
        }
        catch { }
        try {
            const { getVoiceConnection } = dv();
            if (getVoiceConnection && this.guildId) {
                const tracked = getVoiceConnection(this.guildId);
                if (tracked && tracked !== this.conn) {
                    try {
                        tracked.destroy();
                    }
                    catch { }
                }
            }
        }
        catch { }
        this.player = null;
        this.conn = null;
        this.guildId = null;
        this.silenced = false;
        if (!quiet)
            this.emit("ended", "left");
        return this;
    }
    async end() {
        this.leave();
    }
}
exports.DiscordVoice = DiscordVoice;
exports.DcVoice = DiscordVoice;
