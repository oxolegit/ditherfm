import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { account, hookSecret, privateSender, sign, trackFrom } from '../lib/telegram.js';
import { createInbox } from '../lib/inbox.js';
import { handle } from '../lib/telegram-api.js';
import { telegramFile } from '../audio/telegram.js';
import { Playlist } from '../audio/playlist.js';

const token = randomBytes(32).toString('hex');
function fixture(uploads) {
    const docs = new Map(), values = new Map();
    const cache = {
        get: (key) => values.get(key),
        set: (key, value) => values.set(key, structuredClone(value)),
        delete: (key) => values.delete(key),
    };
    const inbox = createInbox({
        async read(key) { return structuredClone(docs.get(key)); },
        async write(key, data, tag) {
            if ((tag || undefined) !== docs.get(key)?.tag) return false;
            docs.set(key, { data: structuredClone(data), tag: String(Number(tag || 0) + 1) });
            return true;
        },
    }, cache);
    const call = (action, headers = {}, body) => handle(new Request('https://example.test/api/telegram', {
        method: 'POST', headers: { 'X-Ditherfm': action, ...headers }, body,
    }), token, inbox, uploads);
    const send = (id, message_id, content) => call('', {
        'X-Telegram-Bot-Api-Secret-Token': hookSecret(token),
    }, JSON.stringify({ message: { from: { id }, chat: { id, type: 'private' }, message_id, ...content } }));
    const issue = async (id) => {
        const response = await send(id, 1, { text: '/start link' });
        const reply = await response.json();
        assert.equal(reply.chat_id, id);
        return reply.text.match(/<code>(.+)<\/code>/)[1];
    };
    const login = async (id) => {
        const response = await call('connect', { 'X-Code': await issue(id) });
        assert.equal(response.status, 204);
        const cookie = response.headers.get('set-cookie');
        assert.match(cookie, /HttpOnly; Secure; SameSite=Strict/);
        return cookie.split(';')[0];
    };
    return { call, send, login, issue, docs, inbox };
}

const song = (title) => ({ audio: { file_id: 'private_' + title, title, mime_type: 'audio/mpeg' } });

test('bot buttons explain sign-in and page through only the private chat owner’s tracks', async (t) => {
    const { call, send, login } = fixture();
    const from = { id: 123, language_code: 'ru' };
    const start = await (await send(123, 1, { from, text: '/start link' })).json();
    const keys = start.reply_markup.inline_keyboard.flat();
    const code = start.text.match(/<code>(.+)<\/code>/)[1];
    assert.equal(keys.find(k => k.copy_text).copy_text.text, code);
    assert.equal(keys.find(k => k.url).url, 'https://dither.mslv.space');
    assert.ok(!keys.some(k => k.url?.includes(code)));
    await login(123);
    await login(456);
    await send(456, 2, song('Private'));
    for (let i = 1; i <= 11; i++) await send(123, i + 1, song('Song &' + i));
    const queries = [];
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
        if (url.endsWith('/answerCallbackQuery')) queries.push(JSON.parse(opts.body).callback_query_id);
        return Response.json({ ok: true, result: true });
    });
    const press = (data, id = 123) => call('', { 'X-Telegram-Bot-Api-Secret-Token': hookSecret(token) },
        JSON.stringify({ callback_query: { id: data, data, from,
            message: { from: { is_bot: true }, message_id: 45, chat: { id, type: 'private' } } } }));
    assert.equal((await press('playlist', 456)).status, 204);
    const first = await (await press('playlist')).json();
    assert.equal(first.chat_id, 123);
    assert.match(first.text, /Song &amp;10/);
    assert.doesNotMatch(first.text, /Private|Song &amp;11/);
    const next = first.reply_markup.inline_keyboard[0][0].callback_data;
    const second = await (await press(next)).json();
    assert.equal(second.method, 'editMessageText');
    assert.equal(second.message_id, 45);
    assert.match(second.text, /Song &amp;11/);
    assert.match((await (await press('background')).json()).text, /Весь плейлист в фоне/);
    assert.match((await (await press('help')).json()).text, /Nightcore/);
    assert.deepEqual(queries, ['playlist', 'page:1', 'background', 'help']);
});

test('a private MP3 can only be sent once and only to the authenticated bot chat', async (t) => {
    let removed = 0, delivered = 0;
    const uploads = {
        async prepare() { return 'https://example.test/temporary'; },
        async read() { return new Blob([new Uint8Array([255, 251, 144, 0])]); },
        async remove() { removed++; },
    };
    const { call, login } = fixture(uploads);
    const a = await login(111), b = await login(222);
    const library = (await call('list', { cookie: a })).headers.get('X-Library');
    const headers = { 'X-Library': library, 'X-Size': '4', cookie: a };
    assert.equal((await call('prepare-mix')).status, 401);
    assert.equal((await call('prepare-mix', { ...headers, cookie: b })).status, 403);
    assert.equal((await call('prepare-mix', { ...headers, 'X-Size': '50000000' })).status, 413);
    const { id } = await (await call('prepare-mix', headers)).json();
    assert.equal((await call('prepare-mix', headers)).status, 429);
    t.mock.method(globalThis, 'fetch', async (url, { body }) => {
        assert.ok(url.endsWith('/sendAudio'));
        assert.equal(body.get('chat_id'), '111');
        assert.equal(body.get('audio').type, 'audio/mpeg');
        assert.equal(body.get('title'), 'Тест');
        delivered++;
        return Response.json({ ok: true });
    });
    const send = (cookie) => call('send-mix', { cookie, 'X-Mix': id, 'X-Chat': '222', 'X-Title': encodeURIComponent('Тест') });
    assert.ok(!(await send(b)).ok);
    const responses = await Promise.all([send(a), send(a)]);
    assert.equal(responses.filter(r => r.status === 204).length, 1);
    assert.equal(delivered, 1);
    assert.equal(removed, 1);
});

test('old playlists can enable bot delivery with /player without replacing the session', async () => {
    const { call, send, inbox } = fixture({ async prepare() { return 'https://example.test/temporary'; } });
    const code = await inbox.issue(account(token, 111));
    const cookie = (await call('connect', { 'X-Code': code })).headers.get('set-cookie').split(';')[0];
    const library = (await call('list', { cookie })).headers.get('X-Library');
    const prepare = () => call('prepare-mix', { cookie, 'X-Library': library, 'X-Size': '1024' });
    assert.equal((await prepare()).status, 409);
    await send(111, 12, { text: '/player' });
    assert.equal((await prepare()).status, 200);
});

test('only Telegram can submit private messages and a code can only be used once', async () => {
    const { call, issue, send } = fixture();
    assert.equal((await call('', { 'X-Telegram-Bot-Api-Secret-Token': 'fake' })).status, 403);
    assert.equal((await send(1, 1, { chat: { type: 'group', id: 2 }, text: '/start' })).status, 204);
    assert.equal((await call('connect', { 'X-Code': 'wrong' })).status, 401);
    const code = await issue(123);
    const results = await Promise.all([1, 2].map(() => call('connect', { 'X-Code': code })));
    assert.deepEqual(results.map((r) => r.status).sort(), [204, 401]);
    assert.equal((await call('list')).status, 401);
    assert.match((await call('disconnect')).headers.get('set-cookie'), /Max-Age=0/);
});

test('rejects expired codes, previous sessions and cross-site calls', async () => {
    const { call, issue, docs, login } = fixture();
    const code = await issue(123);
    [...docs.values()][0].data.expires = 1;
    assert.equal((await call('connect', { 'X-Code': code })).status, 401);
    const cookie = '__Host-ditherfm-telegram=' + sign(token, 'session', '123', 90);
    assert.equal((await call('list', { cookie })).status, 401);
    assert.equal((await call('list', { cookie: await login(123), 'Sec-Fetch-Site': 'cross-site' })).status, 403);
});

test('two users, private lists, private audio and deletion, same account on a second device', async (t) => {
    const { call, send, login } = fixture();
    const a = await login(111), b = await login(222);
    const list = async (cookie) => (await call('list', { cookie })).json();
    assert.deepEqual(await list(a), []);
    await send(111, 21, song('Первый'));
    await send(222, 21, song('Другой'));
    await send(111, 21, song('Первый'));
    const [item] = await list(a);
    assert.equal(item.name, 'Первый.mp3');
    assert.deepEqual(Object.keys(item).sort(), ['key', 'name']);
    assert.deepEqual(await list(await login(111)), [item]);
    assert.equal((await list(b))[0].name, 'Другой.mp3');
    const headers = { cookie: b, 'X-Track': item.key };
    assert.equal((await call('audio', headers)).status, 404);
    await call('remove', headers);
    assert.deepEqual(await list(a), [item]);
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
        if (url === '/api/telegram') return call('audio', { ...opts.headers, cookie: a });
        if (url.endsWith('/getFile')) {
            assert.equal(JSON.parse(opts.body).file_id, 'private_Первый');
            return Response.json({ ok: true, result: { file_path: 'music/file.mp3', file_size: 4 } });
        }
        return new Response(new Uint8Array(4));
    });
    const file = await telegramFile({ remote: item.key, filename: item.name }, new AbortController().signal);
    assert.equal(file.name, item.name);
    assert.equal(file.size, 4);
    await call('remove', { ...headers, cookie: a });
    await send(111, 21, song('Первый'));
    assert.deepEqual(await list(a), []);
    assert.equal((await list(b)).length, 1);
});

test('concurrent arrivals merge and sort by Telegram message ID', async () => {
    const { login, send, inbox } = fixture();
    await login(123);
    await Promise.all([8, 2, 4].map((n) => send(123, n, song(String(n)))));
    const list = await inbox.read(account(token, 123));
    assert.deepEqual(list.tracks.map((t) => t.order), [2, 4, 8]);
});

test('unlinked users, non-audio documents and oversized media do not populate playlists', async () => {
    const { login, send, call, docs } = fixture();
    await send(123, 10, song('Ignored'));
    assert.equal(docs.size, 0);
    const cookie = await login(123);
    await send(123, 11, { document: { file_id: 'x', file_name: 'secret.pdf' } });
    await send(123, 12, { audio: { file_id: 'x', file_name: 'large.wav', file_size: 21 * 1024 ** 2 } });
    assert.deepEqual(await (await call('list', { cookie })).json(), []);
    const m = { chat: { id: 123, type: 'private' }, from: { id: 123 }, message_id: 17 };
    assert.equal(privateSender(m), '123');
    assert.equal(trackFrom({ ...m, voice: { file_id: 'x' } }, '123').type, 'audio/ogg');
    assert.equal(trackFrom({ ...m, document: { file_id: 'd', file_name: 'Track.FLAC' } }, '123').type, 'audio/flac');
});

test('disconnect removes Telegram items and keeps local files', () => {
    const q = new Playlist(), list = [{ name: 'Cloud.mp3', key: 'id' }];
    q.add([{ name: 'local.mp3' }]);
    const local = q.current;
    q.syncTelegram(list);
    assert.equal(q.syncTelegram(list), false);
    assert.equal(q.current, local);
    assert.equal(q.select(1).name, 'Cloud');
    q.syncTelegram([]);
    assert.deepEqual(q.items, [local]);
    assert.equal(q.current, local);
});
