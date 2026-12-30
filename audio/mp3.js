import { createMp3Encoder } from '../vendor/mp3-encoder.js';

// Encode planar Float32 PCM in blocks. LAME reuses its output buffer on each call.
export async function encodeMP3(channels, sampleRate, onProgress = () => {}) {
    const append = await startMP3(channels.length, sampleRate, 320);
    return append(channels, true, onProgress);
}

// Keep one encoder across track boundaries. Flushing it between songs would
// introduce padding and a separate encoder delay at every transition.
export async function startMP3(count, sampleRate, bitrate) {
    const encoder = await createMp3Encoder();
    encoder.configure({ channels: count, sampleRate, bitrate });
    return (channels, last, progress) => encodePart(encoder, channels, last, progress);
}

function encodePart(encoder, channels, last, onProgress) {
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
    if (last) parts.push(encoder.finalize());
    const blob = new Blob(parts, { type: 'audio/mpeg' });
    onProgress(1);
    return blob;
}
