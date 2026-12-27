import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { privateSender, sign, verify, trackFrom } from '../lib/telegram.js';
import { POST } from '../api/telegram.js';
import { receive } from '../audio/telegram.js';

const token = randomBytes(32).toString('hex');
process.env.TELEGRAM_BOT_TOKEN = token;
delete process.env.TELEGRAM_OWNER_ID;
const owner = '12345';
const message = {
    chat: { id: 12345, type: 'private' }, from: { id: 12345 }, message_id: 17,
    audio: { file_id: 'file', title: 'Проба', performer: 'Artist', mime_type: 'audio/mpeg' },
};
const call = (action, headers = {}) => POST(new Request('https://example.test/api/telegram', {
    method: 'POST', headers: { 'X-Ditherfm': action, ...headers },
}));
const session = async () => {
    return '__Host-ditherfm-telegram=' + sign(token, 'session', owner, 60);
};

test('pairing requires the matching private Start command in Telegram', async (t) => {
    let updates = [{ message: { ...message, text: '/start other' } }];
    t.mock.method(globalThis, 'fetch', async (url) => Response.json({
        ok: true, result: url.endsWith('/getMe') ? { username: 'testbot' } : updates,
    }));
    const headers = { 'X-Link': sign(token, 'link', 'my_nonce', 60) };
    const waiting = await call('connect', headers);
    assert.equal(waiting.status, 202);
    assert.equal(waiting.headers.has('set-cookie'), false);
    updates.push({ message: { ...message, text: '/start my_nonce' } });
    const res = await call('connect', headers);
    assert.equal(res.status, 204);
    assert.match(res.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Strict/);
});

test('public pairing is restricted to the configured Telegram owner', async (t) => {
    const updates = [];
    t.mock.method(globalThis, 'fetch', async (url) => Response.json({
        ok: true, result: url.endsWith('/getMe') ? { username: 'testbot' } : updates,
    }));
    assert.equal((await call('begin')).status, 503);
    process.env.TELEGRAM_OWNER_ID = owner;
    t.after(() => { delete process.env.TELEGRAM_OWNER_ID; });
    const begin = await call('begin'), ticket = begin.headers.get('x-link');
    assert.equal(begin.status, 200);
    assert.equal(begin.headers.get('x-bot'), 'testbot');
    assert.ok(!ticket.includes(token));
    assert.notEqual(ticket, (await call('begin')).headers.get('x-link'));
    const nonce = verify(token, 'pair:' + owner, ticket);
    assert.match(nonce, /^[\w-]{24}$/);
    const headers = { 'X-Link': ticket, 'X-Waiting': '1' };
    const text = '/start ' + nonce;
    updates.push({ message: { text, from: { id: 21 }, chat: { id: 21, type: 'private' } } });
    const denied = await call('connect', headers);
    assert.equal(denied.status, 202);
    assert.ok(!denied.headers.has('set-cookie'));
    updates.push({ message: { ...message, text } });
    const ok = await call('connect', headers);
    assert.equal(ok.status, 204);
    const cookie = ok.headers.get('set-cookie').split(';')[0];
    process.env.TELEGRAM_OWNER_ID = '999';
    assert.equal((await call('next', { cookie })).status, 401);
    assert.equal((await call('connect', headers)).status, 401);
});

test('links expire and cannot be used as sessions or acknowledgements', async () => {
    const link = sign(token, 'link', owner, 60);
    assert.equal(verify(token, 'session', link), null);
    for (const bad of [link.replace(owner, '98765'), sign(token, 'link', owner, -1), 'invalid']) {
        assert.equal((await call('connect', { 'X-Link': bad })).status, 401);
    }
    assert.equal((await call('next')).status, 401);
    assert.equal((await call('next', { cookie: await session(), 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.match((await call('disconnect')).headers.get('set-cookie'), /Max-Age=0/);
});

test('only private audio, voice and audio documents from the owner are admitted', () => {
    assert.equal(privateSender(message), owner);
    assert.equal(trackFrom(message, '999'), null);
    assert.equal(trackFrom({ ...message, chat: { id: 12345, type: 'group' } }, owner), null);
    assert.equal(trackFrom({ ...message, from: { id: 12 } }, owner), null);
    const document = { file_id: 'doc', file_name: 'Трек.FLAC' };
    assert.equal(trackFrom({ ...message, audio: null, document }, owner).type, 'audio/flac');
    assert.equal(trackFrom({ ...message, audio: null, document: { ...document, file_name: 'text.pdf' } }, owner), null);
    assert.equal(trackFrom({ ...message, audio: null, voice: { file_id: 'voice' } }, owner).type, 'audio/ogg');
    assert.equal(trackFrom(message, owner).name, 'Artist - Проба.mp3');
});

test('streams tracks in order, ignores other senders and confirms only complete files', async (t) => {
    const cookie = await session(), items = [], offsets = [], ids = [];
    const updates = [
        { update_id: 10, message: { ...message, from: { id: 55 }, chat: { id: 55, type: 'private' } } },
        { update_id: 11, message },
        { update_id: 12, message: { ...message, audio: { ...message.audio, file_size: 21 * 1024 ** 2 } } },
        { update_id: 13, message: { ...message, audio: { ...message.audio, file_id: 'last' } } },
    ];
    let incomplete = true;
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
        if (url === '/api/telegram') return call('next', { cookie, ...opts.headers });
        if (url.endsWith('/getUpdates')) {
            const { offset } = JSON.parse(opts.body);
            offsets.push(offset);
            return Response.json({ ok: true, result: updates.filter((u) => u.update_id >= (offset || 0)) });
        }
        if (url.endsWith('/getFile')) {
            ids.push(JSON.parse(opts.body).file_id);
            return Response.json({ ok: true, result: { file_path: 'music/file.mp3', file_size: 4 } });
        }
        return new Response(new Uint8Array(incomplete ? 2 : 4));
    });
    const pull = (cursor) => receive(cursor, (item) => items.push(item), new AbortController().signal);
    await assert.rejects(pull('invalid'), /Incomplete/);
    assert.equal(items.length, 0);
    incomplete = false;
    const first = await pull();
    assert.equal(first.status, 'tgAdded');
    const skipped = await pull(first.cursor);
    assert.equal(skipped.status, 'tgLarge');
    const last = await pull(skipped.cursor);
    assert.equal((await pull(last.cursor)).status, 'tgReady');
    assert.deepEqual(offsets, [undefined, undefined, 12, 13, 14]);
    assert.deepEqual(ids, ['file', 'file', 'last']);
    assert.equal(items.length, 2);
    assert.equal(items[0].name, 'Artist - Проба.mp3');
    assert.equal(items[0].type, 'audio/mpeg');
});

test('upstream errors never disclose the token or acknowledge a failed request', async (t) => {
    t.mock.method(globalThis, 'fetch', async (url) => { throw new Error(url); });
    const response = await call('next', { cookie: await session() });
    assert.equal(response.status, 502);
    assert.equal(response.headers.get('x-cursor'), null);
    assert.equal((await response.text()).includes(token), false);
});
