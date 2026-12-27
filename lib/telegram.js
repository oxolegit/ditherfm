import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const hookSecret = (token) => createHmac('sha256', token).update('ditherfm:webhook').digest('base64url');
export const account = (token, sender) => createHash('sha256').update(token.split(':')[0] + ':' + sender).digest('base64url');
export const trackKey = (owner, message) => createHash('sha256').update(owner + ':' + message).digest('base64url');

// Each credential has a single purpose and a fixed expiration. The Bot API token
// stays on the server and is also used to sign the private browser credentials.
export function sign(token, purpose, value, seconds) {
    const body = value + '.' + (Math.floor(Date.now() / 1000) + seconds);
    return body + '.' + createHmac('sha256', token).update(purpose + ':' + body).digest('base64url');
}

export function verify(token, purpose, ticket) {
    const parts = /^([\w-]{1,64})\.(\d{10})\.([\w-]{43})$/.exec(ticket || '');
    if (!parts || Number(parts[2]) * 1000 <= Date.now()) return null;
    const [, value, expiry, signature] = parts;
    const expected = createHmac('sha256', token).update(purpose + ':' + value + '.' + expiry).digest('base64url');
    return timingSafeEqual(Buffer.from(signature), Buffer.from(expected)) ? value : null;
}

export async function telegram(token, method, params = {}) {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params), signal: AbortSignal.timeout(15000), redirect: 'error',
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error('Telegram request failed', { cause: data.error_code });
    return data.result;
}

export function privateSender(message) {
    if (message?.chat?.type !== 'private' || message.from?.is_bot || !message.from?.id
        || message.chat.id !== message.from.id) return null;
    return String(message.from.id);
}

const formats = {
    mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac',
    ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', webm: 'audio/webm',
};

export function trackFrom(message, owner) {
    if (!owner || privateSender(message) !== owner) return null;
    const file = message.audio || message.voice || message.document;
    if (!file?.file_id) return null;
    const ext = file.file_name?.split('.').pop().toLowerCase();
    const format = Object.hasOwn(formats, ext) ? ext
        : Object.keys(formats).find((key) => formats[key] === file.mime_type) || (message.voice && 'ogg');
    if (!format) return null;
    const title = [file.performer, file.title].filter(Boolean).join(' - ');
    const base = title || file.file_name?.replace(/\.[^.]+$/, '') || 'Telegram ' + message.message_id;
    const clean = Array.from(base.replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ').trim()).slice(0, 150).join('');
    return { id: file.file_id, size: file.file_size, type: formats[format], name: (clean || 'Telegram') + '.' + format };
}
