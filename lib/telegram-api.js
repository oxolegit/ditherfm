import { timingSafeEqual } from 'node:crypto';
import { account, hookSecret, privateSender, sign, telegram, trackFrom, trackKey, verify } from './telegram.js';

const MAX = 20 * 1024 * 1024, SESSION = 90 * 86400;
const cookie = '__Host-ditherfm-telegram';
const sessionCookie = (value, age) => `${cookie}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
const answer = (status, headers = {}, body = null) => new Response(body, {
    status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
});
const json = (obj) => answer(200, { 'Content-Type': 'application/json' }, JSON.stringify(obj));

async function incoming(request, token, inbox) {
    const secret = Buffer.from(request.headers.get('x-telegram-bot-api-secret-token'));
    const expected = Buffer.from(hookSecret(token));
    if (secret.length !== expected.length || !timingSafeEqual(secret, expected)) return answer(403);
    const { message } = await request.json();
    const sender = privateSender(message);
    if (!sender || !Number.isSafeInteger(message.message_id)) return answer(204);
    const owner = account(token, sender);
    const ru = message.from.language_code?.startsWith('ru');
    // Telegram executes a Bot API method returned as the webhook response.
    const reply = (text) => json({ method: 'sendMessage', chat_id: message.chat.id, text, parse_mode: 'HTML' });
    if (/^\/(?:start|link)(?:\s|$)/.test(message.text || '')) {
        const code = await inbox.issue(owner);
        return reply(ru
            ? `Код для входа на dither.mslv.space\n\n<code>${code}</code>\n\nВведи его на сайте в течение 10 минут. Никому не передавай код.`
            : `Sign in at dither.mslv.space\n\n<code>${code}</code>\n\nEnter this code on the site within 10 minutes. Never share it.`);
    }
    const track = trackFrom(message, sender);
    if (!track) return answer(204);
    if (track.size > MAX) return reply(ru ? 'Файл больше 20 МБ.' : 'The file exceeds 20 MB.');
    const saved = await inbox.add(owner, {
        ...track, order: message.message_id, key: trackKey(owner, message.message_id),
    });
    if (!saved) return reply(ru ? 'Сначала введи код на сайте. Получить код — /start' : 'Sign in on the site first. Get a code with /start');
    return answer(204);
}

async function streamAudio(token, track) {
    let file;
    try {
        file = await telegram(token, 'getFile', { file_id: track.id });
    } catch (error) {
        if (error.cause === 400) return answer(422);
        throw error;
    }
    if (file.file_size > MAX) return answer(413);
    if (!file.file_path || !/^[\w./-]+$/.test(file.file_path) || file.file_path.includes('..')) return answer(422);
    const audio = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`, {
        signal: AbortSignal.timeout(45000), redirect: 'error',
    });
    if (!audio.ok || !audio.body) return answer(502);
    const size = Number(audio.headers.get('content-length')) || file.file_size || track.size;
    if (size > MAX) {
        await audio.body.cancel();
        return answer(413);
    }
    return answer(200, { 'Content-Type': track.type, 'X-Track-Size': String(size || 0) }, audio.body);
}

export async function handle(request, token, inbox) {
    const headers = request.headers, action = headers.get('x-ditherfm');
    try {
        if (!token) return answer(503);
        if (headers.has('x-telegram-bot-api-secret-token')) return await incoming(request, token, inbox);
        if (headers.get('sec-fetch-site') && headers.get('sec-fetch-site') !== 'same-origin') return answer(403);
        if (action === 'disconnect') return answer(204, { 'Set-Cookie': sessionCookie('', 0) });
        if (action === 'begin') {
            const bot = await telegram(token, 'getMe');
            return answer(200, { 'X-Bot': bot.username });
        }
        if (action === 'connect') {
            const owner = await inbox.redeem(headers.get('x-code'));
            if (!owner) return answer(401);
            return answer(204, { 'Set-Cookie': sessionCookie(sign(token, 'library', owner, SESSION), SESSION) });
        }
        const entry = headers.get('cookie')?.split(/;\s*/).find((s) => s.startsWith(cookie + '='));
        const owner = verify(token, 'library', entry?.slice(cookie.length + 1));
        if (!owner) return answer(401);
        const key = headers.get('x-track');
        if (action === 'remove' || action === 'audio') {
            if (!/^[\w-]{43}$/.test(key || '')) return answer(400);
            if (action === 'remove') {
                await inbox.remove(owner, key);
                return answer(204);
            }
            const track = (await inbox.read(owner))?.tracks.find((item) => item.key === key);
            return track ? await streamAudio(token, track) : answer(404);
        }
        if (action !== 'list') return answer(400);
        const data = await inbox.read(owner);
        if (!data) return answer(401);
        return json(data.tracks.map(({ key, name }) => ({ key, name })));
    } catch {
        // Never expose upstream errors, which may contain the bot token or a private path.
        return answer(502);
    }
}
