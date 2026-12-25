"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.opus = opus;
exports.encoder = encoder;
exports.decoder = decoder;
exports.encodePcm = encodePcm;
exports.decodeOpus = decodeOpus;
const opusscript_1 = __importDefault(require("opusscript"));
function opus() {
    return opusscript_1.default;
}
function encoder(rate, channels, app) {
    const Opus = opus();
    return new Opus(rate || 48000, channels || 1, app ?? Opus.Application.AUDIO);
}
function decoder(rate, channels) {
    const Opus = opus();
    return new Opus(rate || 48000, channels || 1);
}
function encodePcm(pcmBuffer, sampleRate, channels) {
    const rate = sampleRate || 48000;
    const ch = channels || 1;
    const enc = encoder(rate, ch);
    const frameSamples = Math.floor(rate / 50);
    const out = [];
    const frameBytes = frameSamples * ch * 2;
    try {
        for (let i = 0; i < pcmBuffer.length; i += frameBytes) {
            let chunk = pcmBuffer.slice(i, i + frameBytes);
            if (chunk.length < frameBytes) {
                // Pad the final partial frame so OpusScript never encodes stale samples.
                const padded = Buffer.alloc(frameBytes);
                chunk.copy(padded);
                chunk = padded;
            }
            out.push(enc.encode(chunk, frameSamples));
        }
    }
    finally {
        try {
            enc.delete();
        }
        catch { }
    }
    return Buffer.concat(out);
}
function decodeOpus(packet, sampleRate, channels) {
    const dec = decoder(sampleRate, channels);
    try {
        return dec.decode(packet);
    }
    finally {
        try {
            dec.delete();
        }
        catch { }
    }
}
