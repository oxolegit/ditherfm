import { encodeMP3 } from './mp3.js';

self.onmessage = async ({ data: { channels, sampleRate } }) => {
    try {
        const blob = await encodeMP3(channels, sampleRate, (progress) => self.postMessage({ progress }));
        self.postMessage({ blob });
    } catch (error) {
        self.postMessage({ error: String(error) });
    }
};
