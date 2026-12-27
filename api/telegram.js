import { randomBytes } from 'node:crypto';
import { sign, verify, telegram, trackFrom, privateSender } from '../lib/telegram.js';

const MAX = 20 * 1024 * 1024, SESSION = 90 * 86400;
const cookie = '__Host-ditherfm-telegram';
const sessionCookie = (value, age) => `${cookie}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
const answer = (status, headers = {}, body = null) => new Response(body, {
    status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
});

export async function POST(request) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const headers = request.headers, action = headers.get('x-ditherfm');
    if (headers.get('sec-fetch-site') && headers.get('sec-fetch-site') !== 'same-origin') return answer(403);
    if (action === 'disconnect') return answer(204, { 'Set-Cookie': sessionCookie('', 0) });
    if (!token) return answer(503);
    const allowed = process.env.TELEGRAM_OWNER_ID;
    if (action === 'begin') {
        if (!/^\d{1,16}$/.test(allowed || '')) return answer(503);
        const nonce = randomBytes(18).toString('base64url');
        try {
            const bot = await telegram(token, 'getMe');
            return answer(200, {
                'X-Link': sign(token, 'pair:' + allowed, nonce, 600), 'X-Bot': bot.username,
            });
        } catch { return answer(502); }
    }
    if (action === 'connect') {
        const link = headers.get('x-link');
        const nonce = (allowed && verify(token, 'pair:' + allowed, link)) || verify(token, 'link', link);
        if (!nonce) return answer(401);
        try {
            const updates = await telegram(token, 'getUpdates', { limit: 100, timeout: 0, allowed_updates: ['message'] });
            const match = updates.find(({ message }) => {
                const sender = privateSender(message);
                return sender && (!allowed || sender === allowed) && message.text === '/start ' + nonce;
            });
            if (!match) {
                if (updates.length === 100) return answer(409);
                if (headers.get('x-waiting') === '1') return answer(202);
                const bot = await telegram(token, 'getMe');
                return answer(202, { 'X-Bot': bot.username });
            }
            const owner = privateSender(match.message);
            return answer(204, { 'Set-Cookie': sessionCookie(sign(token, 'session', owner, SESSION), SESSION) });
        } catch { return answer(502); }
    }
    if (action !== 'next') return answer(400);
    const entry = headers.get('cookie')?.split(/;\s*/).find((s) => s.startsWith(cookie + '='));
    const owner = verify(token, 'session', entry?.slice(cookie.length + 1));
    if (!owner || (allowed && owner !== allowed)) return answer(401);
    // Acknowledge only updates that the browser has already handled. An expired
    // cursor falls back to the first pending update, even after long idle periods.
    const cursor = 'offset:' + owner;
    const offset = Number(verify(token, cursor, headers.get('x-cursor'))) || undefined;
    const next = (id) => ({ 'X-Cursor': sign(token, cursor, id + 1, 86400) });
    try {
        const updates = await telegram(token, 'getUpdates', {
            offset, limit: 50, timeout: 0, allowed_updates: ['message'],
        });
        for (const update of updates) {
            const track = trackFrom(update.message, owner);
            if (!track) continue;
            const ack = next(update.update_id);
            if (track.size > MAX) return answer(413, ack);
            let file;
            try {
                file = await telegram(token, 'getFile', { file_id: track.id });
            } catch (error) {
                if (error.cause === 400) return answer(422, ack);
                throw error;
            }
            if (file.file_size > MAX) return answer(413, ack);
            if (!file.file_path || !/^[\w./-]+$/.test(file.file_path) || file.file_path.includes('..')) return answer(422, ack);
            const audio = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`, {
                signal: AbortSignal.timeout(45000), redirect: 'error',
            });
            if (audio.status === 404) return answer(422, ack);
            if (!audio.ok || !audio.body) return answer(502);
            const size = Number(audio.headers.get('content-length')) || file.file_size || track.size;
            if (size > MAX) {
                await audio.body.cancel();
                return answer(413, ack);
            }
            return answer(200, {
                ...ack, 'Content-Type': track.type, 'X-Track-Name': encodeURIComponent(track.name),
                'X-Track-Size': String(size || 0),
            }, audio.body);
        }
        return answer(204, updates.length ? next(updates.at(-1).update_id) : {});
    } catch {
        // Upstream errors can include the secret Bot API URL.
        return answer(502);
    }
}
