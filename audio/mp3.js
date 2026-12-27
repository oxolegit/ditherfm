import { createMp3Encoder } from '../vendor/mp3-encoder.js';

// Encode planar Float32 PCM in blocks. LAME reuses its output buffer on each call.
export async function encodeMP3(channels, sampleRate, onProgress = () => {}) {
    const encoder = await createMp3Encoder();
    encoder.configure({ channels: channels.length, sampleRate, bitrate: 320 });
    const parts = [], length = channels[0].length, block = 1152 * 32;
    let percent = 0;
    for (let i = 0; i < length; i += block) {
        const samples = channels.map((ch) => ch.subarray(i, i + block));
        parts.push(encoder.encode(samples).slice());
        const next = Math.floor(100 * (i + block) / length);
        if (next > percent && next < 100) {
            percent = next;
            onProgress(next / 100);
        }
    }
    parts.push(encoder.finalize());
    const blob = new Blob(parts, { type: 'audio/mpeg' });
    onProgress(1);
    return blob;
}
