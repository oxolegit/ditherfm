import { encodeMP3, startMP3 } from './mp3.js';

let append;
self.onmessage = async ({ data: { channels, sampleRate, last } }) => {
    try {
        const progress = (progress) => self.postMessage({ progress });
        if (last !== undefined) append ??= await startMP3(channels.length, sampleRate, 192);
        const blob = append ? append(channels, last, progress) : await encodeMP3(channels, sampleRate, progress);
        self.postMessage({ blob });
    } catch (error) {
        self.postMessage({ error: String(error) });
    }
};
