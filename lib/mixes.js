import { get, del, issueSignedToken, presignUrl } from '@vercel/blob';

// The browser writes one short-lived private object directly, including for
// tracks larger than the Vercel Function request body limit.
const path = (id) => 'mixes/' + id + '.mp3';
export const mixes = {
    async prepare(id, size) {
        const scope = {
            pathname: path(id), allowedContentTypes: ['audio/mpeg'], maximumSizeInBytes: size,
            validUntil: Date.now() + 600000,
        };
        const grant = await issueSignedToken({ ...scope, operations: ['put'] });
        const { presignedUrl } = await presignUrl(grant, {
            ...scope, operation: 'put', access: 'private', addRandomSuffix: false,
            allowOverwrite: false, ttlDays: 1,
        });
        return presignedUrl;
    },
    async read(id) {
        const response = await get(path(id), { access: 'private', useCache: false });
        if (!response?.stream) throw new Error('Missing audio');
        return new Response(response.stream).blob();
    },
    async remove(id) { await del(path(id)); },
};

export async function sendMix(token, chat, title, blob, keyboard) {
    const body = new FormData();
    body.set('chat_id', chat);
    body.set('title', title);
    if (keyboard) body.set('reply_markup', JSON.stringify(keyboard));
    body.set('audio', blob.slice(0, blob.size, 'audio/mpeg'), title + '.mp3');
    const response = await fetch(`https://api.telegram.org/bot${token}/sendAudio`, {
        method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(90000),
    });
    if (!response.ok || !(await response.json()).ok) throw new Error('Delivery failed');
}
