import { timingSafeEqual } from 'node:crypto';
import { mixes, sendMix } from './mixes.js';
import { menu } from './telegram-menu.js';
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
    const update = await request.json();
    const query = update.callback_query;
    // Buttons belong to a bot message. Only trust the person pressing the
    // button, and only in their own private chat, never the message author.
    const message = query ? {
        chat: query.message?.chat, from: query.from, message_id: query.message?.message_id,
    } : update.message;
    const sender = privateSender(message);
    if (!sender || !Number.isSafeInteger(message.message_id)) return answer(204);
    const owner = account(token, sender);
    const ru = message.from.language_code?.startsWith('ru');
    const ui = menu(message.chat.id, ru);
    if (query) {
        // Clear Telegram's loading indicator even if a playlist read takes time.
        await telegram(token, 'answerCallbackQuery', { callback_query_id: query.id }).catch(() => {});
    }
    const command = query?.data || /^\/(\w+)(?:@\w+)?(?:\s|$)/.exec(message.text || '')?.[1];
    if (command === 'start' || command === 'link') return json(ui.welcome(await inbox.issue(owner, sender)));
    if (command === 'add') return json(ui.add());
    if (command === 'background') return json(ui.background());
    const page = /^page:(\d{1,6})$/.exec(command);
    if (command === 'playlist' || page) {
        const data = await inbox.read(owner);
        if (!data) return json(ui.connect());
        const reply = ui.playlist(data.tracks, Number(page?.[1] || 0));
        if (page && query) Object.assign(reply, { method: 'editMessageText', message_id: message.message_id });
        return json(reply);
    }
    if (command === 'player') {
        if (!await inbox.enablePlayer(owner, sender)) return json(ui.connect());
        return json(ui.reply(ru ? 'Готово. Вернитесь на сайт и нажмите «Отправить в Telegram».' : 'Ready. Return to the site and tap Send to Telegram.'));
    }
    const track = trackFrom(message, sender);
    if (!track) {
        if (message.document || message.video || /^https?:\/\//i.test(message.text || '')) return json(ui.add());
        return json(ui.help());
    }
    if (track.size > MAX) return json(ui.reply(ru ? 'Файл больше 20 МБ. Пришлите файл поменьше или откройте его на сайте.' : 'The file exceeds 20 MB. Send a smaller file or open it on the site.'));
    const saved = await inbox.add(owner, {
        ...track, order: message.message_id, key: trackKey(owner, message.message_id),
    }, sender);
    return json(saved ? ui.saved(track.name) : ui.connect());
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

export async function handle(request, token, inbox, uploads = mixes) {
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
        const library = trackKey(owner, 'mix');
        if (action === 'prepare-mix') {
            if (headers.get('x-library') !== library) return answer(403);
            const size = Number(headers.get('x-size'));
            if (!Number.isSafeInteger(size) || size < 4 || size > 49000000) return answer(413);
            const { id, status } = await inbox.reserveMix(owner, size);
            if (!id) return answer(status);
            return json({ id, url: await uploads.prepare(id, size) });
        }
        if (action === 'send-mix') {
            const id = headers.get('x-mix');
            if (!/^[\w-]{24}$/.test(id || '')) return answer(400);
            const title = Array.from(decodeURIComponent(headers.get('x-title') || '').replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ').trim()).slice(0, 150).join('') || 'ditherfm';
            const { chat, size } = await inbox.takeMix(owner, id) || {};
            if (!chat || account(token, chat) !== owner) return answer(403);
            try {
                const blob = await uploads.read(id);
                if (blob.size !== size) return answer(422);
                const [a, b, c] = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
                if (!(a === 0xff && (b & 0xe6) === 0xe2) && !(a === 73 && b === 68 && c === 51)) return answer(422);
                await sendMix(token, chat, title, blob);
                return answer(204);
            } finally {
                // Incomplete uploads and failed cleanup also have a one-day TTL.
                await uploads.remove(id).catch(() => {});
            }
        }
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
        const response = json(data.tracks.map(({ key, name }) => ({ key, name })));
        response.headers.set('X-Library', library);
        return response;
    } catch {
        // Never expose upstream errors, which may contain the bot token or a private path.
        return answer(502);
    }
}
