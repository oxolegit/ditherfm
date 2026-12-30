// UI: files and the playlist, playback through the nightcore chain, the visualiser loop,
// settings remembered between visits.
import { Engine, MODES, LIMITS, modeOf, semitones, clampSetting } from './audio/engine.js';
import { createFeatures } from './audio/features.js';
import { Playlist } from './audio/playlist.js';
import { bindMediaKeys, chapterAt, chapterStep, checkpoint, restoreSelection, updatePosition } from './audio/session.js';
import { youtubeId } from './audio/youtube.js';
import { startTelegram, telegramFile, removeTelegram, library, sendTelegramMix } from './audio/telegram.js';
import { renderPlaylist, renderTrack } from './audio/wav.js';
import { Pipeline } from './viz/pipeline.js';
import { VideoRecorder, videoTypes, VIDEO_SIZES, VIDEO_FPS, defaultVideo, parseSize, videoBitrate } from './viz/record.js';
import { renderVideo as renderOffline, offlineVideo, supportedCodecs, CODECS } from './viz/offline.js';
import { Director } from './viz/director.js';
import { PRESETS, presetById } from './viz/presets.js';
import { makePreset } from './viz/random.js';
import { DITHERS, DEFAULT_DITHER } from './viz/dither.js';
import { isSeed } from './gen/rng.js';
import { STRINGS, detectLang, applyStrings, formatTime } from './i18n.js';

// The same pairs as bitmap.
const PALETTES = {
    cv: { ink: '#3F3A39', paper: '#EDF2F4' },
    cvInverse: { ink: '#EDF2F4', paper: '#3F3A39' },
    graphite: { ink: '#1D1D1F', paper: '#F3F0E8' },
    blueprint: { ink: '#EAF0FF', paper: '#1F3C88' },
    sepia: { ink: '#5A3A26', paper: '#F2E6D0' },
    riso: { ink: '#E8432E', paper: '#F6F1E7' },
    moss: { ink: '#2E3A26', paper: '#DDE3C9' },
    night: { ink: '#A9B8FF', paper: '#0F1222' },
};

const $ = (id) => document.getElementById(id);
const els = {
    modes: $('modes'), rate: $('rate'), rateOut: $('rateOut'), bass: $('bass'), bassOut: $('bassOut'), reverb: $('reverb'), reverbOut: $('reverbOut'),
    preset: $('preset'), nextPreset: $('nextPreset'), randomPreset: $('randomPreset'), lock: $('lock'),
    palettes: $('palettes'), customColors: $('customColors'), inkColor: $('inkColor'), paperColor: $('paperColor'),
    dither: $('dither'), px: $('px'), pxOut: $('pxOut'), wav: $('wav'), mp3: $('mp3'),
    video: $('video'), videoSize: $('videoSize'), videoFps: $('videoFps'), videoCodec: $('videoCodec'), videoHint: $('videoHint'),
    frame: $('frame'), view: $('view'), empty: $('empty'), dropHint: $('dropHint'), fail: $('fail'), files: $('files'), moreFiles: $('moreFiles'),
    meta: $('meta'), play: $('play'), prev: $('prev'), next: $('next'), seek: $('seek'), time: $('time'), fullscreen: $('fullscreen'),
    radio: $('radio'), radioStart: $('radioStart'), background: $('background'),
    queue: $('queue'), tracks: $('tracks'), repeat: $('repeat'), volume: $('volume'), mute: $('mute'),
};

// ─── Settings ───────────────────────────────────────────────────────────────────────
const KEY = 'ditherfm:settings';
const hex = (v) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v.toLowerCase() : null);

const phone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 768;
const { size: videoSize, fps: videoFps } = defaultVideo(phone);

const state = {
    videoSize, videoFps, videoCodec: 'avc',
    ...MODES.nightcore, palette: 'cv', ink: '#3f3a39', paper: '#edf2f4', dither: DEFAULT_DITHER, px: 3,
    preset: null, locked: false, repeat: true, volume: 0.5, muted: false, lang: detectLang(),
};

function loadSettings() {
    let s = {};
    try { s = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
    for (const k of ['rate', 'bass', 'reverb']) if (k in s) state[k] = clampSetting(k, s[k]);
    if (s.palette in PALETTES || s.palette === 'custom') state.palette = s.palette;
    if (hex(s.ink)) state.ink = hex(s.ink);
    if (hex(s.paper)) state.paper = hex(s.paper);
    if (DITHERS.includes(s.dither)) state.dither = s.dither;
    if (s.px >= 1 && s.px <= 8) state.px = Math.round(s.px);
    if (typeof s.preset === 'string') state.preset = s.preset;
    state.locked = s.locked === true;
    state.repeat = s.repeat !== false;
    if (s.vol >= 0 && s.vol <= 1) state.volume = +s.vol;
    state.muted = s.muted === true;
    if (parseSize(s.videoSize)) state.videoSize = s.videoSize;
    if (VIDEO_FPS.includes(s.videoFps)) state.videoFps = s.videoFps;
    if (s.videoCodec in CODECS) state.videoCodec = s.videoCodec;
}

let saveTimer = 0;
function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    const { lang, volume, ...rest } = state;
    try { localStorage.setItem(KEY, JSON.stringify({ ...rest, vol: volume })); } catch {}
}
function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 300);
}

const t = () => STRINGS[state.lang];
const look = () => (state.palette === 'custom' ? { ink: state.ink, paper: state.paper } : PALETTES[state.palette]);

loadSettings();

// ─── Audio ──────────────────────────────────────────────────────────────────────────
const engine = new Engine();
engine.set(state);
engine.setVolume(state.volume, state.muted);
const playlist = new Playlist();
playlist.repeat = state.repeat;
const features = createFeatures();

function renderSound() {
    const mode = modeOf(state);
    els.modes.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    els.rate.value = state.rate;
    els.bass.value = state.bass;
    els.reverb.value = state.reverb;
    const st = semitones(state.rate);
    els.rateOut.textContent = `×${state.rate.toFixed(2)} · ${st >= 0 ? '+' : '−'}${Math.abs(st).toFixed(1)} ${t().st}`;
    els.bassOut.textContent = `+${state.bass} ${t().db}`;
    els.reverbOut.textContent = `${Math.round(state.reverb * 100)}%`;
}

function setSound(values) {
    Object.assign(state, values);
    engine.set(state);
    renderSound();
    save();
}

els.modes.addEventListener('click', (e) => {
    const id = e.target.closest('[data-mode]')?.dataset.mode;
    if (id) setSound(MODES[id]);
});
for (const k of Object.keys(LIMITS)) els[k].addEventListener('input', () => setSound({ [k]: +els[k].value }));

// ─── Playlist and transport ─────────────────────────────────────────────────────────
let failTimer = 0;
function fail(message) {
    els.fail.textContent = message;
    els.fail.hidden = false;
    clearTimeout(failTimer);
    failTimer = setTimeout(() => (els.fail.hidden = true), 3500);
}

function addFiles(files, autoplay = true) {
    const hadTrack = !!playlist.current;
    if (!playlist.add(files)) return fail(t().notAudio);
    // On the radio new files only join the queue.
    if (!hadTrack && !engine.radio) load(autoplay);
    renderQueue();
}

const positionKey = 'ditherfm:position';
let pendingTrack = null, resumePosition = 0, lastSaved = 0;
function rememberPosition() {
    if (engine.radio || pendingTrack || engine.file !== playlist.current?.file) return;
    const chapter = activeChapter();
    const mark = checkpoint(chapter?.item || playlist.current, chapter || (mix && nativeAudio.readyState ? {
        currentTime: nativeAudio.currentTime * mix.rate, duration: engine.audio.duration, ended: nativeAudio.ended,
    } : engine.audio));
    if (mark) {
        try { sessionStorage.setItem(positionKey, JSON.stringify(mark)); } catch {}
        lastSaved = Date.now();
    }
}

function syncTelegram(tracks) {
    if (mix && mix.owner !== library) closePlayer(false);
    if (preparation && preparation.owner !== library) cancelPreparation();
    const current = playlist.current;
    if (!playlist.syncTelegram(tracks)) return;
    if (mix?.chapters?.some(c => !playlist.items.includes(c.item))) closePlayer(false);
    if (preparation?.items.some(item => !playlist.items.includes(item))) cancelPreparation();
    let position = 0;
    if (!current && tracks.length && !engine.radio) {
        try { position = restoreSelection(playlist, JSON.parse(sessionStorage.getItem(positionKey))); } catch {}
    }
    if (!tracks.length) {
        try { sessionStorage.removeItem(positionKey); } catch {}
    }
    if (playlist.current !== current) {
        if (!engine.radio) return load(false, position);
        if (current?.remote) engine.unload();
    }
    renderQueue();
}

async function load(autoplay, position = 0) {
    if (mix) closePlayer(false);
    if (preparation) cancelPreparation();
    seeking = false;
    resumePosition = position;
    pendingTrack?.abort();
    pendingTrack = null;
    const item = playlist.current;
    if (!item) return stop();
    if (recording) finishVideo();
    if (engine.radio) radioOff();
    // Only keep the selected Telegram track in memory.
    for (const other of playlist.items) if (other !== item && other.remote) other.file = null;
    if (item.remote && !item.file) {
        const request = pendingTrack = new AbortController();
        engine.unload();
        // Safari needs a gesture to resume Web Audio. Do this before the network wait.
        if (autoplay && engine.buffered && typeof AudioContext !== 'undefined') {
            try {
                engine.ensure();
                if (engine.ctx.state !== 'running') engine.ctx.resume().catch(() => {});
            } catch {}
        }
        mediaTitle(item.name);
        renderQueue();
        renderTransport();
        updateMeta();
        try {
            const file = await telegramFile(item, request.signal);
            if (request.signal.aborted || playlist.current !== item) return;
            item.file = file;
        } catch {
            if (!request.signal.aborted) fail(t().tgInvalid);
            return;
        } finally {
            if (pendingTrack === request) {
                pendingTrack = null;
                renderQueue();
                renderTransport();
            }
        }
    }
    engine.load(item.file);
    if (autoplay) play();
    mediaTitle(item.name);
    renderQueue();
    renderTransport();
    updateMeta();
}

function play() {
    if (preparation || mix) return;
    if (!engine.radio && !playlist.current?.file) {
        if (!pendingTrack && playlist.current) load(true);
        return;
    }
    engine.play().then(() => {
        // The radio has no player events of its own.
        if (engine.radio && engine.playing) recording?.resume(), renderTransport();
    }, (error) => {
        if (error?.name !== 'AbortError') fail(t().playError);
    });
}

function pause() {
    if (pendingTrack) {
        pendingTrack.abort();
        pendingTrack = null;
        renderQueue();
    }
    engine.pause();
    renderTransport();
    if (engine.radio) recording?.pause();
}

const togglePlay = () => (pendingTrack || engine.playing || engine.starting ? pause() : play());

function stop() {
    engine.unload();
    mediaTitle(null);
    renderQueue();
    renderTransport();
    updateMeta();
}

function step(dir) {
    if (engine.radio) return;
    if (dir < 0 && engine.audio.currentTime > 3) return engine.seek(0);
    const wasPlaying = engine.playing;
    if (playlist.step(dir)) load(wasPlaying || dir > 0);
}

function renderTransport() {
    const radio = !!engine.radio, has = !!playlist.current || radio;
    els.play.disabled = !has;
    els.prev.disabled = els.next.disabled = !has || radio;
    els.seek.disabled = !playlist.current?.file || radio || !Number.isFinite(engine.audio.duration);
    els.wav.disabled = els.mp3.disabled = !playlist.current?.file || radio || !!exporting;
    els.background.hidden = !playlist.current?.file || radio || !player.showModal;
    els.background.disabled = !!exporting || !!recording;
    $('playAll').disabled = !!exporting || !!recording || radio || !playlist.current?.file;
    els.radio.setAttribute('aria-pressed', String(radio));
    els.rate.disabled = radio;
    els.rate.title = radio ? t().radioSpeed : '';
    els.video.disabled = (!radio && !playlist.current?.file) || !videoType || !pipeline;
    const action = pendingTrack ? 'cancelLoad' : engine.playing || engine.starting ? 'pause' : 'play';
    els.play.firstElementChild.textContent = t()[action];
    els.play.firstElementChild.dataset.i18n = action;
    if (mix) return;
    try {
        if (navigator.mediaSession) navigator.mediaSession.playbackState = !has ? 'none' : engine.playing ? 'playing' : 'paused';
    } catch {}
    updatePosition(navigator.mediaSession, !radio && has ? engine.audio : null);
    els.empty.hidden = has;
    renderTime();
}

function setVolume(v, muted) {
    state.volume = Math.max(0, Math.min(1, Math.round(v * 100) / 100));
    state.muted = muted;
    engine.setVolume(state.volume, state.muted);
    renderVolume();
    save();
}

function renderVolume() {
    els.volume.value = state.muted ? 0 : state.volume;
    els.mute.setAttribute('aria-pressed', String(state.muted || state.volume === 0));
    els.mute.textContent = state.muted || state.volume === 0 ? t().muted : t().mute;
    els.volume.title = `${t().volume}: ${state.muted ? 0 : Math.round(state.volume * 100)}%`;
}

// Moving the slider always unmutes; unmuting from zero comes back at half volume.
function toggleMute() {
    const silent = state.muted || state.volume === 0;
    setVolume(silent ? state.volume || 0.5 : state.volume, !silent);
}

els.volume.addEventListener('input', () => setVolume(+els.volume.value, false));
els.mute.addEventListener('click', toggleMute);

let seeking = false;
function renderTime() {
    const radio = engine.radio;
    if (radio) {
        els.seek.value = radio.time / radio.duration;
        els.time.textContent = `${formatTime(radio.time)} / ${formatTime(radio.duration)}`;
        return;
    }
    const a = engine.audio, d = Number.isFinite(a.duration) ? a.duration : 0;
    if (!seeking) els.seek.value = d ? a.currentTime / d : 0;
    // Shown in track time: with nightcore the clock runs faster, as the music does.
    els.time.textContent = `${formatTime(a.currentTime)} / ${formatTime(d)}`;
}

function renderQueue() {
    $('playAll').hidden = playlist.items.length < 2 || !player.showModal;
    els.queue.hidden = !playlist.items.length;
    els.tracks.replaceChildren(...playlist.items.map((item, i) => {
        const li = document.createElement('li');
        if (i === playlist.index) li.setAttribute('aria-current', 'true');
        const pick = document.createElement('button');
        pick.type = 'button';
        pick.className = 'pick';
        const n = document.createElement('span');
        n.className = 'n';
        n.textContent = String(i + 1).padStart(2, '0');
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = item.name + (pendingTrack && item === playlist.current ? ' …' : '');
        pick.append(n, name);
        pick.addEventListener('click', () => {
            playlist.select(i);
            load(true);
        });
        const drop = document.createElement('button');
        drop.type = 'button';
        drop.className = 'drop';
        drop.textContent = '×';
        drop.setAttribute('aria-label', `${t().remove}: ${item.name}`);
        drop.addEventListener('click', async () => {
            if (item.remote) {
                drop.disabled = true;
                try { await removeTelegram(item.remote); }
                catch { drop.disabled = false; return fail(t().tgRemoveError); }
            }
            const index = playlist.items.indexOf(item);
            if (index < 0) return;
            const wasCurrent = index === playlist.index, wasPlaying = engine.playing;
            playlist.remove(index);
            if (wasCurrent && engine.radio && item.remote) engine.unload();
            if (wasCurrent && !engine.radio) load(wasPlaying);
            else renderQueue();
        });
        li.append(pick, drop);
        return li;
    }));
    els.repeat.setAttribute('aria-pressed', String(playlist.repeat));
}

const audio = engine.audio;
engine.onStateChange = renderTransport;
audio.addEventListener('play', () => {
    recording?.resume();
    renderTransport();
});
audio.addEventListener('pause', () => {
    rememberPosition();
    recording?.pause();
    renderTransport();
});
audio.addEventListener('timeupdate', () => {
    renderTime();
    if (Date.now() - lastSaved > 5000) rememberPosition();
});
audio.addEventListener('loadedmetadata', () => {
    if (resumePosition) engine.seek(resumePosition);
    resumePosition = 0;
    renderTransport();
});
for (const event of ['seeked', 'ratechange', 'playing']) audio.addEventListener(event, () => {
    if (!engine.radio && !mix) updatePosition(navigator.mediaSession, audio);
});
audio.addEventListener('ended', () => {
    // A recording covers one track: it ends here instead of moving on.
    if (recording) return finishVideo();
    if (playlist.step(1)) load(true);
    else renderTransport();
});
audio.addEventListener('error', () => {
    if (audio.getAttribute('src')) fail(t().playError);
});

els.play.addEventListener('click', togglePlay);
els.prev.addEventListener('click', () => step(-1));
els.next.addEventListener('click', () => step(1));
els.seek.addEventListener('input', () => {
    seeking = true;
    const d = audio.duration;
    if (Number.isFinite(d)) els.time.textContent = `${formatTime(+els.seek.value * d)} / ${formatTime(d)}`;
});
els.seek.addEventListener('change', () => {
    seeking = false;
    engine.seek(+els.seek.value * audio.duration);
    renderTime();
});
for (const event of ['pointercancel', 'blur']) els.seek.addEventListener(event, () => {
    seeking = false;
    renderTime();
});
function toggleRepeat() {
    playlist.repeat = state.repeat = !playlist.repeat;
    if (mix?.chapters) {
        nativeAudio.loop = playlist.repeat;
        $('chapterRepeat').setAttribute('aria-pressed', String(playlist.repeat));
    }
    renderQueue();
    save();
}
els.repeat.addEventListener('click', toggleRepeat);
$('chapterRepeat').addEventListener('click', toggleRepeat);

for (const input of [els.files, els.moreFiles]) {
    input.addEventListener('change', () => {
        addFiles(input.files);
        input.value = '';
    });
}

// The optional local server enables this form for the configured channel.
let importing = null;
function importStatus(key) {
    $('youtubeStatus').dataset.i18n = key;
    $('youtubeStatus').textContent = t()[key] || '';
}

$('youtubeCancel').addEventListener('click', () => importing?.abort());
$('youtubeUrl').addEventListener('input', () => importStatus(''));
$('youtube').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (importing) return;
    const input = $('youtubeUrl'), id = youtubeId(input.value);
    if (!id) return importStatus('youtubeInvalid');
    importing = new AbortController();
    input.disabled = $('youtubeAdd').hidden = true;
    $('youtubeCancel').hidden = false;
    importStatus('youtubeBusy');
    try {
        const response = await fetch('/api/youtube/' + id, {
            method: 'POST', headers: { 'X-Ditherfm': '1' }, signal: importing.signal,
        });
        if (response.status === 422) return importStatus('youtubeRejected');
        if (response.status === 503) return importStatus('youtubeUnavailable');
        const type = response.headers.get('Content-Type');
        if (!response.ok || !type?.startsWith('audio/')) return importStatus('youtubeError');
        const name = decodeURIComponent(response.headers.get('X-Track-Name') || id);
        const blob = await response.blob();
        if (!blob.size) return importStatus('youtubeError');
        addFiles([new File([blob], name, { type })]);
        input.value = '';
        importStatus('youtubeAdded');
    } catch (error) {
        importStatus(error.name === 'AbortError' ? '' : 'youtubeError');
    } finally {
        importing = null;
        input.disabled = $('youtubeAdd').hidden = false;
        $('youtubeCancel').hidden = true;
    }
});

// Files dropped anywhere on the page.
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
const setDragging = (on) => {
    els.frame.classList.toggle('dragging', on);
    els.dropHint.hidden = !on;
};
window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    setDragging(true);
});
window.addEventListener('dragover', (e) => {
    if (hasFiles(e)) e.preventDefault();
});
window.addEventListener('dragleave', () => {
    if (--dragDepth <= 0) dragDepth = 0, setDragging(false);
});
window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    setDragging(false);
    addFiles(e.dataTransfer.files);
});

function mediaTitle(title) {
    if (!navigator.mediaSession || typeof MediaMetadata === 'undefined') return;
    try {
        navigator.mediaSession.metadata = title ? new MediaMetadata({
            title, artist: 'ditherfm', artwork: [{ src: '/apple-touch-icon.png', type: 'image/png' }],
        }) : null;
    } catch {}
}

const mediaKeys = {
    play, pause, stop: () => { pause(); engine.seek(0); },
    previoustrack: () => step(-1), nexttrack: () => step(1),
    seekto: ({ seekTime }) => engine.seek(seekTime),
    seekbackward: ({ seekOffset }) => engine.seek(audio.currentTime - (seekOffset || 10)),
    seekforward: ({ seekOffset }) => engine.seek(audio.currentTime + (seekOffset || 10)),
};
bindMediaKeys(navigator.mediaSession, mediaKeys);

// A standalone element plays the finished mix even if Web Audio is suspended.
// Return the media keys to the browser while its native controls are active.
const player = $('player'), nativeAudio = $('nativeAudio');
const preparing = $('preparing');
let mix = null, preparation = null;

function activeChapter() {
    if (!mix?.chapters || !nativeAudio.readyState) return null;
    return chapterAt(mix.chapters, nativeAudio.currentTime, mix.rate);
}

function showChapter() {
    const current = activeChapter();
    if (!current || mix.index === current.index) return;
    mix.index = current.index;
    $('playerTitle').textContent = `${current.index + 1} / ${mix.chapters.length} · ${current.item.name}`;
    mediaTitle(current.item.name);
    rememberPosition();
}

function skipChapter(direction) {
    if (!mix?.chapters) return;
    const time = chapterStep(mix.chapters, nativeAudio.currentTime, direction, nativeAudio.loop);
    if (time !== null) nativeAudio.currentTime = time;
    showChapter();
}
$('chapterPrev').onclick = () => skipChapter(-1);
$('chapterNext').onclick = () => skipChapter(1);

function openPlayer(item, file, rate, chapters = null) {
    player.showModal();
    pause();
    mix = { item, file, rate, chapters, owner: library, url: URL.createObjectURL(file) };
    $('playerTitle').textContent = file.name;
    player.querySelector('[data-i18n="playerHint"]').textContent = chapters ? t().queueHint : t().playerHint;
    $('chapters').hidden = !chapters;
    nativeAudio.loop = !!chapters && playlist.repeat;
    $('chapterRepeat').setAttribute('aria-pressed', String(nativeAudio.loop));
    const tooLarge = file.size > 49000000;
    $('sendMix').hidden = !library || tooLarge;
    $('sendMix').disabled = false;
    $('mixStatus').textContent = tooLarge ? t().sendLarge : library ? t().sendHint : t().sendConnect;
    bindMediaKeys(navigator.mediaSession, Object.fromEntries(Object.keys(mediaKeys).map(key => [key, null])));
    if (chapters) bindMediaKeys(navigator.mediaSession, {
        previoustrack: () => skipChapter(-1), nexttrack: () => skipChapter(1),
    });
    try { if (navigator.mediaSession) navigator.mediaSession.playbackState = 'none'; } catch {}
    updatePosition(navigator.mediaSession, null);
    nativeAudio.src = mix.url;
    nativeAudio.muted = engine.muted;
    try { nativeAudio.volume = engine.volume ** 2; } catch {}
    const offset = chapters?.find(c => c.item === item)?.start || 0;
    mix.position = offset + (audio.ended ? 0 : audio.currentTime / rate);
    cancelAnimationFrame(animation);
}

function closePlayer(restore = true) {
    if (!mix) return;
    mix.transfer?.abort();
    nativeAudio.pause();
    const current = activeChapter();
    const target = current?.item || mix.item;
    const position = nativeAudio.ended ? 0 : current?.currentTime ?? nativeAudio.currentTime * mix.rate;
    const resume = restore && nativeAudio.readyState && playlist.items.includes(target);
    URL.revokeObjectURL(mix.url);
    mix = null;
    nativeAudio.removeAttribute('src');
    nativeAudio.load();
    player.close();
    bindMediaKeys(navigator.mediaSession, mediaKeys);
    if (resume && playlist.current !== target) {
        playlist.select(playlist.items.indexOf(target));
        load(false, position);
    } else {
        if (resume) engine.seek(position);
        mediaTitle(playlist.current?.name);
    }
    restoreView();
}

$('back').onclick = () => closePlayer();
player.addEventListener('cancel', (event) => { event.preventDefault(); closePlayer(); });
$('saveMix').onclick = () => download(mix.file, mix.file.name);
$('sendMix').onclick = async () => {
    const current = mix;
    const transfer = current.transfer = new AbortController();
    const timer = setTimeout(() => transfer.abort(), 240000);
    $('sendMix').disabled = true;
    $('mixStatus').textContent = t().sending;
    let result = 'sendError';
    try {
        result = await sendTelegramMix(current.file, current.owner, transfer.signal);
    } catch {} finally {
        clearTimeout(timer);
        if (mix === current) {
            $('mixStatus').textContent = t()[result];
            $('sendMix').disabled = result === 'sent';
        }
    }
};
nativeAudio.addEventListener('loadedmetadata', () => {
    if (mix && mix.position > 0) nativeAudio.currentTime = mix.position;
    showChapter();
});
nativeAudio.addEventListener('timeupdate', () => {
    showChapter();
    if (mix && Date.now() - lastSaved > 5000) rememberPosition();
});
nativeAudio.addEventListener('pause', () => { if (mix) rememberPosition(); });
nativeAudio.addEventListener('error', () => {
    if (mix) { closePlayer(); fail(t().playError); }
});

// ─── Audio export ───────────────────────────────────────────────────────────────────
let exporting = null, audioProgress = 0;

// "Track (nightcore).wav", or the speed for a hand-tuned mix.
function exportName(item, settings, ext) {
    if (item.radio) return `${item.name}.${ext}`;
    const mode = modeOf(settings);
    return `${item.name} (${mode && mode !== 'original' ? mode : `x${settings.rate.toFixed(2)}`}).${ext}`;
}

function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function showAudioProgress(p) {
    audioProgress = p;
    els[exporting].textContent = t().audioBusy.replace('{p}', Math.round(p * 100));
}

async function exportAudio(format) {
    const item = playlist.current;
    if (!item?.file || engine.radio || exporting) return;
    exporting = format;
    const settings = { ...engine.settings };
    renderTransport();
    showAudioProgress(0);
    try {
        const ext = format === 'background' ? 'mp3' : format;
        const blob = await renderTrack(item.file, settings, showAudioProgress, ext);
        const name = exportName(item, settings, ext);
        if (format !== 'background') download(blob, name);
        else if (item === playlist.current && !engine.radio && !recording) {
            openPlayer(item, new File([blob], name, { type: 'audio/mpeg' }), settings.rate);
        }
    } catch {
        fail(t().audioError);
    } finally {
        exporting = null;
        els[format].textContent = t()[format];
        renderTransport();
    }
}

els.wav.addEventListener('click', () => exportAudio('wav'));
els.mp3.addEventListener('click', () => exportAudio('mp3'));
els.background.addEventListener('click', () => exportAudio('background'));

function cancelPreparation() {
    preparation?.abort();
    preparation = null;
    preparing.close();
    restoreView();
}
$('abortAll').onclick = cancelPreparation;
preparing.addEventListener('cancel', (event) => { event.preventDefault(); cancelPreparation(); });
$('playAll').onclick = async () => {
    if (preparation || exporting || recording || engine.radio || !playlist.current?.file) return;
    const items = playlist.items.slice(), item = playlist.current;
    const settings = { ...engine.settings };
    const controller = new AbortController();
    const job = preparation = { items, owner: library, abort: () => controller.abort() };
    pause();
    cancelAnimationFrame(animation);
    preparing.showModal();
    $('prepareNote').textContent = t().prepareNote;
    $('abortAll').textContent = t().cancelLoad;
    const progress = (index, fraction) => {
        if (job !== preparation) return;
        $('prepareName').textContent = `${index + 1} / ${items.length} · ${items[index].name}`;
        $('prepareProgress').value = (index + fraction) / items.length;
    };
    try {
        const { blob, chapters } = await renderPlaylist(items, settings,
            (entry, signal) => entry.file || telegramFile(entry, signal), progress, controller.signal);
        if (job !== preparation) return;
        const name = exportName({ name: 'ditherfm playlist' }, settings, 'mp3');
        preparing.close();
        openPlayer(item, new File([blob], name, { type: 'audio/mpeg' }), settings.rate, chapters);
        preparation = null;
    } catch {
        if (job !== preparation) return;
        if (!preparing.open) preparing.showModal();
        $('prepareNote').textContent = t().prepareError;
        $('abortAll').textContent = t().back;
    }
};

// ─── Video export ───────────────────────────────────────────────────────────────────
const types = videoTypes(), videoType = types[0] || null;
let recording = null;
// While recording, the visuals are drawn at the video's own size; the screen shows it letterboxed.
let captureSize = null;

function capture(size) {
    captureSize = size;
    els.frame.classList.toggle('recording', !!size);
    resize();
    renderTransport();
}

function buildVideoOptions() {
    const option = (value, text) => Object.assign(document.createElement('option'), { value, textContent: text });
    els.videoSize.replaceChildren(...VIDEO_SIZES.map(([w, h]) => option(`${w}x${h}`, `${w}×${h}`)));
    els.videoFps.replaceChildren(...VIDEO_FPS.map((f) => option(f, `${f} fps`)));
    els.videoSize.value = state.videoSize;
    els.videoFps.value = state.videoFps;
}
els.videoSize.addEventListener('change', () => { state.videoSize = els.videoSize.value; save(); });
els.videoFps.addEventListener('change', () => { state.videoFps = +els.videoFps.value; save(); });
els.videoCodec.addEventListener('change', () => { state.videoCodec = els.videoCodec.value; save(); });

// Frame-by-frame export needs WebCodecs; the codecs on offer are the ones this browser encodes.
let codecs = [];
let rendering = null, renderProgress = 0;
if (offlineVideo()) {
    supportedCodecs(1920, 1080, 30).then((list) => {
        codecs = list;
        els.videoCodec.replaceChildren(...list.map((id) => Object.assign(document.createElement('option'), { value: id, textContent: t().codecs[id] })));
        if (list.includes(state.videoCodec)) els.videoCodec.value = state.videoCodec;
        els.videoCodec.hidden = !list.length;
        renderVideo();
    });
}

// The current track rendered frame by frame, with the look and the sound as they are now.
async function exportOffline() {
    const item = playlist.current;
    if (!item || rendering) return;
    const [w, h] = parseSize(state.videoSize), fps = state.videoFps, settings = { ...engine.settings };
    const job = {
        file: item.file, settings, look: look(), dither: state.dither, px: state.px,
        preset: director.current?.preset || PRESETS[0], locked: director.locked,
        size: [w, h], fps, codec: codecs.includes(state.videoCodec) ? state.videoCodec : codecs[0], bitrate: videoBitrate(w, h, fps),
    };
    rendering = new AbortController();
    renderProgress = 0;
    renderVideo();
    try {
        const blob = await renderOffline(job, {
            signal: rendering.signal,
            onProgress: (p) => {
                renderProgress = p;
                renderVideo();
            },
        });
        download(blob, exportName(item, settings, 'mp4'));
    } catch (error) {
        if (error?.name !== 'AbortError') {
            console.error(error);
            fail(t().videoError);
        }
    }
    rendering = null;
    renderVideo();
}

function renderVideo() {
    const radio = engine.radio;
    const d = radio ? radio.duration : audio.duration, now = radio ? radio.time : audio.currentTime;
    // Tracks are rendered frame by frame where the browser can; the radio is always recorded live.
    const offline = !radio && codecs.length > 0;
    els.video.textContent = rendering
        ? t().videoRender.replace('{p}', Math.round(renderProgress * 100))
        : recording
            ? t().videoBusy.replace('{p}', Number.isFinite(d) && d ? Math.round((now / d) * 100) : 0)
            : t().video.replace('{ext}', (offline ? 'mp4' : videoType?.ext || 'mp4').toUpperCase());
    els.video.title = videoType || offline ? '' : t().noVideo;
    els.video.setAttribute('aria-pressed', String(!!(recording || rendering)));
    els.videoSize.disabled = els.videoFps.disabled = (!videoType && !offline) || !!recording || !!rendering;
    els.videoCodec.disabled = !offline || !!rendering;
    els.videoHint.textContent = offline ? t().videoHintOffline : t().videoHint;
}

// From the top of the current track, with the sound and the look as they are now. The radio
// cannot be rewound, so there it runs from now to the end of the song on air.
async function startVideo() {
    const radio = engine.radio;
    const item = radio ? { name: `ditherfm lo-fi FM ${radio.song.seed}`, radio: true } : playlist.current;
    if (!item || !videoType || !pipeline || recording) return;
    try {
        const sound = engine.tap();
        if (!radio) {
            engine.pause();
            engine.seek(0);
        }
        capture(parseSize(state.videoSize));
        const rec = new VideoRecorder(els.view, sound, types, state.videoFps);
        rec.item = item;
        rec.settings = { ...engine.settings };
        recording = rec;
        // An encoder that gives up mid-way is reported at once, not at the end of the track.
        rec.done.catch(() => {
            if (recording !== rec) return;
            recording = null;
            capture(null);
            renderVideo();
            fail(t().videoError);
        });
        rec.start();
        renderVideo();
        await engine.play();
    } catch {
        recording = null;
        capture(null);
        renderVideo();
        fail(t().videoError);
    }
}

async function finishVideo() {
    const rec = recording;
    if (!rec) return;
    recording = null;
    // A track stops at its end; the radio plays on.
    if (!engine.radio) engine.pause();
    const file = rec.stop();
    capture(null);
    renderVideo();
    try {
        download(await file, exportName(rec.item, rec.settings, rec.ext));
    } catch {
        fail(t().videoError);
    }
}

// ─── Radio ──────────────────────────────────────────────────────────────────────────
function radioOn() {
    pendingTrack?.abort();
    pendingTrack = null;
    if (recording) finishVideo();
    const radio = engine.radioOn();
    radio.onSong = () => {
        // A radio recording is one song long.
        if (recording) finishVideo();
        updateMeta();
        renderTime();
    };
    radio.onBeat = () => {
        renderTime();
        if (recording) renderVideo();
    };
    mediaTitle(t().radioTitle);
    play();
    renderQueue();
    renderTransport();
    updateMeta();
}

function radioOff() {
    if (recording) finishVideo();
    engine.radioOff();
    renderTransport();
    updateMeta();
}

function toggleRadio() {
    if (!engine.radio) return radioOn();
    radioOff();
    // Back to the queue where it was, paused.
    if (playlist.current) load(false);
}

els.radio.addEventListener('click', toggleRadio);
els.radioStart.addEventListener('click', radioOn);

els.video.addEventListener('click', () => {
    if (rendering) return rendering.abort();
    if (recording) return finishVideo();
    if (!engine.radio && codecs.length) return exportOffline();
    startVideo();
});
audio.addEventListener('timeupdate', () => recording && renderVideo());

// ─── Visuals ────────────────────────────────────────────────────────────────────────
let pipeline = null;
try {
    pipeline = new Pipeline(els.view);
} catch {
    els.fail.textContent = t().noWebgl;
    els.fail.hidden = false;
}

const director = new Director();
director.locked = state.locked;
director.onChange = (preset) => {
    state.preset = preset.id;
    renderPresets();
    updateMeta();
    save();
};

function presetFromId(id) {
    if (!id) return null;
    if (id.startsWith('seed:') && isSeed(id.slice(5))) return makePreset(id.slice(5));
    return presetById(id);
}

function renderPresets() {
    const current = director.current?.preset;
    const options = PRESETS.map((p) => [p.id, p.name]);
    if (current?.seed) options.push([current.id, `seed ${current.seed}`]);
    els.preset.replaceChildren(...options.map(([id, name]) => {
        const o = document.createElement('option');
        o.value = id;
        o.textContent = name;
        return o;
    }));
    if (current) els.preset.value = current.id;
    els.lock.setAttribute('aria-pressed', String(director.locked));
}

els.preset.addEventListener('change', () => {
    const p = presetFromId(els.preset.value);
    if (p) director.set(p);
});
els.nextPreset.addEventListener('click', () => director.next());
els.randomPreset.addEventListener('click', () => director.random());
function toggleLock() {
    director.locked = state.locked = !director.locked;
    renderPresets();
    save();
}
els.lock.addEventListener('click', toggleLock);

function buildPalettes() {
    const items = [...Object.entries(PALETTES), ['custom', { ink: state.ink, paper: state.paper }]];
    els.palettes.replaceChildren(...items.map(([id, p]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'swatch' + (id === 'custom' ? ' custom' : '');
        b.setAttribute('role', 'radio');
        b.dataset.palette = id;
        b.dataset.paletteLabel = id;
        b.style.setProperty('--ink', p.ink);
        b.style.setProperty('--paper', p.paper);
        b.addEventListener('click', () => {
            state.palette = id;
            renderLook();
            save();
        });
        return b;
    }));
}

function buildDithers() {
    els.dither.replaceChildren(...DITHERS.map((id) => {
        const o = document.createElement('option');
        o.value = id;
        o.textContent = t().dithers[id];
        return o;
    }));
    els.dither.value = state.dither;
}

function renderLook() {
    els.palettes.querySelectorAll('[data-palette]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.palette === state.palette)));
    els.customColors.hidden = state.palette !== 'custom';
    els.inkColor.value = state.ink;
    els.paperColor.value = state.paper;
    els.palettes.querySelector('.custom')?.style.setProperty('--ink', state.ink);
    els.palettes.querySelector('.custom')?.style.setProperty('--paper', state.paper);
    els.dither.value = state.dither;
    els.px.value = state.px;
    els.pxOut.textContent = `${state.px} px`;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', look().paper);
}

els.inkColor.addEventListener('input', () => { state.ink = els.inkColor.value; renderLook(); save(); });
els.paperColor.addEventListener('input', () => { state.paper = els.paperColor.value; renderLook(); save(); });
els.dither.addEventListener('change', () => { state.dither = els.dither.value; save(); });
els.px.addEventListener('input', () => {
    state.px = +els.px.value;
    renderLook();
    resize();
    save();
});

function updateMeta() {
    const preset = director.current?.preset;
    const parts = [];
    const song = engine.radio?.song;
    if (song) parts.push(t().radioTitle, `${song.chords[0].name} · ${song.bpm} BPM`);
    else if (playlist.current) parts.push(playlist.current.name);
    if (preset) parts.push(preset.seed ? `seed ${preset.seed}` : preset.name);
    els.meta.textContent = parts.join(' · ') || ' ';
}

const mobile = matchMedia('(max-width: 800px)');
function resize() {
    if (!pipeline) return;
    // At 1080p one "pixel" of the setting is two video pixels, as on a 2× screen.
    if (captureSize) {
        const [w, h] = captureSize, scale = Math.min(w, h) / 540;
        return pipeline.resize(w / scale, h / scale, scale, state.px);
    }
    const r = els.view.getBoundingClientRect();
    pipeline.resize(r.width, r.height, Math.min(window.devicePixelRatio || 1, mobile.matches ? 1.5 : 2), state.px);
}
new ResizeObserver(resize).observe(els.frame);

// Analyser buffers, reused every frame.
const FFT = 2048;
const freq = [new Float32Array(FFT / 2), new Float32Array(FFT / 2)];
const waves = [new Float32Array(FFT), new Float32Array(FFT)];
const mag = new Float32Array(FFT / 2);

let last = performance.now(), clock = 0, animation = 0;
function frame(now) {
    if (document.hidden || !pipeline || mix || preparation) return;
    if (mobile.matches && !recording && now - last < 32) {
        animation = requestAnimationFrame(frame);
        return;
    }
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    clock += dt;
    let a;
    if (engine.ctx && engine.playing) {
        engine.analysers.forEach((an, c) => {
            an.getFloatFrequencyData(freq[c]);
            an.getFloatTimeDomainData(waves[c]);
        });
        for (let i = 0; i < mag.length; i++) mag[i] = 0.5 * (10 ** (freq[0][i] / 20) + 10 ** (freq[1][i] / 20));
        a = features.update(mag, engine.ctx.sampleRate / FFT, waves, dt);
    } else a = features.idle(dt);
    const { params, snippet } = director.update(dt, a, clock);
    pipeline.render(params, snippet, a, clock, { ...look(), dither: state.dither });
    animation = requestAnimationFrame(frame);
}

function suspendView() {
    cancelAnimationFrame(animation);
    seeking = false;
    rememberPosition();
    if (saveTimer) saveNow();
}

function restoreView() {
    if (document.hidden || preparation) return;
    if (mix) return showChapter();
    seeking = false;
    engine.restore();
    renderTransport();
    updateMeta();
    cancelAnimationFrame(animation);
    last = performance.now();
    if (pipeline) animation = requestAnimationFrame(frame);
}

document.addEventListener('visibilitychange', () => document.hidden ? suspendView() : restoreView());
window.addEventListener('pagehide', suspendView);
window.addEventListener('pageshow', (event) => { if (event.persisted) restoreView(); });
els.view.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    cancelAnimationFrame(animation);
    pipeline = null;
    renderTransport();
});
els.view.addEventListener('webglcontextrestored', () => {
    try {
        pipeline = new Pipeline(els.view);
        resize();
        restoreView();
    } catch { fail(t().noWebgl); }
});

// ─── Full screen ────────────────────────────────────────────────────────────────────
function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else els.frame.requestFullscreen?.().catch(() => {});
}
els.fullscreen.addEventListener('click', toggleFullscreen);
els.frame.addEventListener('dblclick', toggleFullscreen);

let idleTimer = 0;
els.frame.addEventListener('mousemove', () => {
    els.frame.classList.remove('idle');
    clearTimeout(idleTimer);
    if (document.fullscreenElement) idleTimer = setTimeout(() => els.frame.classList.add('idle'), 2000);
});

// ─── Keyboard ───────────────────────────────────────────────────────────────────────
document.addEventListener('keydown', (e) => {
    if (mix || preparation) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest?.('input, select, textarea')) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const actions = {
        ' ': () => (playlist.current || engine.radio) && togglePlay(),
        ArrowLeft: () => engine.seek(audio.currentTime - 5),
        ArrowRight: () => engine.seek(audio.currentTime + 5),
        ArrowUp: () => step(-1),
        ArrowDown: () => step(1),
        n: () => director.next(),
        r: () => director.random(),
        l: toggleLock,
        f: toggleFullscreen,
        m: toggleMute,
        q: toggleRadio,
        '-': () => setVolume(state.volume - 0.1, false),
        '=': () => setVolume(state.volume + 0.1, false),
        '+': () => setVolume(state.volume + 0.1, false),
    };
    // Same keys on a Russian layout.
    const ru = { т: 'n', к: 'r', д: 'l', а: 'f', ь: 'm', й: 'q' };
    const action = actions[key] || actions[ru[key]];
    if (!action) return;
    e.preventDefault();
    action();
});

// ─── Language ───────────────────────────────────────────────────────────────────────
function setLang(lang) {
    state.lang = lang;
    document.querySelectorAll('[data-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
    applyStrings(lang);
    buildDithers();
    renderSound();
    renderVolume();
    renderQueue();
    renderTransport();
    if (exporting) showAudioProgress(audioProgress);
    renderVideo();
}
document.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang)));

// ─── Start ──────────────────────────────────────────────────────────────────────────
buildPalettes();
buildVideoOptions();
setLang(state.lang);
startTelegram(syncTelegram, t).catch(() => fail(t().tgError));
renderLook();
director.set(presetFromId(state.preset) || PRESETS[Math.floor(Math.random() * PRESETS.length)], { instant: true });
if (pipeline) {
    resize();
    animation = requestAnimationFrame(frame);
}
