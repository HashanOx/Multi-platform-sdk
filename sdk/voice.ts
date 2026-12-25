import OpusScript from "opusscript";

export function opus(): any {
  return OpusScript;
}

export function encoder(rate?: number, channels?: number, app?: number): any {
  const Opus = opus();
  return new (Opus as any)(rate || 48000, channels || 1, app ?? Opus.Application.AUDIO);
}

export function decoder(rate?: number, channels?: number): any {
  const Opus = opus();
  return new (Opus as any)(rate || 48000, channels || 1);
}

export function encodePcm(pcmBuffer: Buffer, sampleRate?: number, channels?: number): Buffer {
  const rate = sampleRate || 48000;
  const ch = channels || 1;
  const enc = encoder(rate, ch);
  const frameSamples = Math.floor(rate / 50);
  const out: Buffer[] = [];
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
  } finally {
    try {
      enc.delete();
    } catch {  }
  }
  return Buffer.concat(out);
}

export function decodeOpus(packet: Buffer, sampleRate?: number, channels?: number): Buffer {
  const dec = decoder(sampleRate, channels);
  try {
    return dec.decode(packet);
  } finally {
    try {
      dec.delete();
    } catch {  }
  }
}
