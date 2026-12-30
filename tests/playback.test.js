import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../audio/engine.js';
import { Playlist } from '../audio/playlist.js';
import { bindMediaKeys, chapterAt, chapterStep, checkpoint, restoreSelection, updatePosition } from '../audio/session.js';
import { encodeMP3, startMP3 } from '../audio/mp3.js';

test('playlist chapters follow source time, skip, wrap and stop at the right boundaries', () => {
    const chapters = [
        { item: { remote: 'first' }, start: 0, duration: 30 },
        { item: { remote: 'second' }, start: 24, duration: 45 },
    ];
    assert.equal(chapterAt(chapters, 23.99, 1.25).index, 0);
    assert.equal(chapterAt(chapters, 24, 1.25).index, 1);
    const current = chapterAt(chapters, 28, 1.25);
    assert.deepEqual(checkpoint(current.item, current), { key: 'second', position: 5 });
    assert.equal(chapterStep(chapters, 28, -1, false), 24);
    assert.equal(chapterStep(chapters, 25, -1, false), 0);
    assert.equal(chapterStep(chapters, 28, 1, true), 0);
    assert.equal(chapterStep(chapters, 28, 1, false), null);
    assert.equal(chapterStep(chapters, 0, -1, true), 24);
});

test('encoding across two song boundaries is identical to one uninterrupted encode', async () => {
    const pcm = Float32Array.from({ length: 44100 }, (_, i) => 0.1 * Math.sin(i / 10));
    const append = await startMP3(2, 44100, 320);
    const parts = [0, 10000, 32000].map((start, i) => {
        const samples = pcm.subarray(start, [10000, 32000, pcm.length][i]);
        return append([samples, samples], i === 2, () => {});
    });
    const reference = await encodeMP3([pcm, pcm], 44100);
    assert.ok(Buffer.from(await new Blob(parts).arrayBuffer()).equals(Buffer.from(await reference.arrayBuffer())));
});

test('resume the same Telegram upload after reordering, never a different account or a local file', () => {
    const list = new Playlist();
    list.syncTelegram([{ name: 'test.wav', key: 'first' }, { name: 'test.wav', key: 'second' }]);
    const mark = checkpoint(list.current, { currentTime: 9, duration: 30 });
    list.move(0, 1);
    list.select(0);
    assert.equal(restoreSelection(list, mark), 9);
    assert.equal(list.index, 1);
    list.syncTelegram([{ name: 'test.wav', key: 'other' }]);
    assert.equal(restoreSelection(list, mark), 0);
    assert.equal(list.current.remote, 'other');
    assert.equal(checkpoint({}, { currentTime: 6, duration: 10 }), null);
    assert.equal(checkpoint(list.current, { currentTime: 30, duration: 30 }).position, 0);
});

test('unsupported actions do not disable supported media keys or expose stale positions', () => {
    const actions = [], positions = [];
    const session = {
        setActionHandler(action) {
            if (action === 'seekto') throw new Error('Unsupported');
            actions.push(action);
        },
        setPositionState(value) { positions.push(value); },
    };
    bindMediaKeys(session, { play() {}, seekto() {}, pause() {} });
    assert.deepEqual(actions, ['play', 'pause']);
    updatePosition(session, { currentTime: 8, duration: 7, playbackRate: 1.25 });
    updatePosition(session, { duration: NaN });
    assert.deepEqual(positions, [{ position: 7, duration: 7, playbackRate: 1.25 }, undefined]);
});

function player(ctx) {
    return Object.assign(Object.create(Engine.prototype), {
        ctx, file: {}, settings: { rate: 1.25 },
        audio: {
            paused: true,
            play() { this.paused = false; },
            pause() { this.paused = true; },
        },
    });
}

test('a late decode cannot restart playback after a pause', async () => {
    const engine = player({ state: 'running' });
    let finish;
    engine.buffered = true;
    engine.decode = () => new Promise(resolve => { finish = resolve; });
    const start = engine.play();
    assert.ok(engine.starting);
    engine.pause();
    finish();
    await start;
    assert.ok(!engine.starting && !engine.playing);
});

test('an interrupted context cannot leave the player stuck or auto-start after a timeout', async (t) => {
    let resume;
    const engine = player({ state: 'interrupted', resume: () => new Promise(resolve => { resume = resolve; }) });
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const start = engine.play();
    t.mock.timers.tick(21000);
    await assert.rejects(start, /timed out/);
    assert.equal(engine.starting, false);
    resume();
    await Promise.resolve();
    assert.equal(engine.playing, false);
    engine.ctx.state = 'running';
    await engine.play();
    assert.ok(engine.playing);
    engine.ctx.state = 'interrupted';
    engine.restore();
    assert.equal(engine.playing, false);
});
