// Only a paired browser polls. Acknowledge a message after its complete file
// reaches the playlist, never when the first response headers arrive.
const storage = 'ditherfm:telegram';
const post = (action, headers, signal) => fetch('/api/telegram', {
    method: 'POST', headers: { 'X-Ditherfm': action, ...headers }, signal,
    cache: 'no-store', redirect: 'error',
});

export async function receive(cursor, add, signal) {
    const response = await post('next', cursor ? { 'X-Cursor': cursor } : {}, signal);
    if (response.status === 401) return { status: 'tgExpired' };
    const next = response.headers.get('X-Cursor') || '';
    if (response.status === 204) return { status: 'tgReady', cursor: next };
    if (!next) throw new Error('Inbox unavailable');
    if (response.status === 413) return { status: 'tgLarge', cursor: next };
    if (response.status === 422) return { status: 'tgInvalid', cursor: next };
    const type = response.headers.get('Content-Type');
    if (!response.ok || !type?.startsWith('audio/')) throw new Error('Invalid response');
    const name = decodeURIComponent(response.headers.get('X-Track-Name'));
    const size = Number(response.headers.get('X-Track-Size'));
    const blob = await response.blob();
    if (!blob.size || (size && blob.size !== size)) throw new Error('Incomplete file');
    signal.throwIfAborted();
    add(new File([blob], name, { type }));
    return { status: 'tgAdded', cursor: next };
}

export async function startTelegram(add, t) {
    const $ = (name) => document.getElementById('tg' + name);
    const start = $('Start'), stop = $('Disconnect'), pair = $('Pair'), manual = $('Manual');
    const label = (element, key) => {
        element.dataset.i18n = key;
        element.textContent = t()[key] || '';
    };
    const show = (key) => label($('Status'), key);
    let timer, controller;
    function reset(key = '') {
        controller?.abort();
        clearTimeout(timer);
        start.hidden = false;
        stop.hidden = pair.hidden = manual.hidden = true;
        pair.removeAttribute('href');
        $('Command').textContent = '';
        show(key);
    }
    function expire() {
        localStorage.removeItem(storage);
        reset('tgExpired');
    }
    stop.onclick = async () => {
        reset();
        start.disabled = true;
        try {
            localStorage.removeItem(storage);
            await post('disconnect');
        } catch { show('tgError'); }
        finally { start.disabled = false; }
    };
    $('Copy').onclick = async () => {
        try {
            await navigator.clipboard.writeText($('Command').textContent);
            label($('Copy'), 'tgCopied');
        } catch {
            const range = document.createRange();
            range.selectNodeContents($('Command'));
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
        }
    };
    window.addEventListener('storage', (event) => {
        if (event.key === storage && !event.newValue) reset();
    });

    function run(mode, link) {
        reset();
        controller = new AbortController();
        const { signal } = controller;
        start.hidden = true;
        stop.hidden = false;
        label(stop, 'tgCancel');
        show('tgBegin');
        let delay = 5000;
        const later = (fn, ms) => {
            if (!signal.aborted) timer = setTimeout(fn, ms);
        };
        function connected() {
            pair.hidden = manual.hidden = true;
            $('Command').textContent = '';
            pair.removeAttribute('href');
            label(stop, 'tgDisconnect');
            show('tgReady');
            poll();
        }
        async function connect() {
            try {
                const first = !link;
                const response = first ? await post('begin', {}, signal)
                    : await post('connect', { 'X-Link': link, 'X-Waiting': pair.hidden ? '0' : '1' }, signal);
                if (signal.aborted) return;
                if (response.status === 401) return expire();
                if (first && response.status === 200) link = response.headers.get('X-Link');
                else if (response.status === 204) {
                    localStorage.setItem(storage, 'ready');
                    return connected();
                } else if (response.status !== 202) return reset('tgError');

                if (pair.hidden) {
                    const username = response.headers.get('X-Bot');
                    const nonce = link?.split('.')[0];
                    if (!/^[\w]{5,32}$/.test(username || '') || !/^[\w-]{1,64}$/.test(nonce || '')) return reset('tgError');
                    pair.href = 'https://t.me/' + username + '?start=' + nonce;
                    $('Command').textContent = '/start ' + nonce;
                    label($('Copy'), 'tgCopy');
                    pair.hidden = manual.hidden = false;
                }
                show('tgWaiting');
                later(connect, 4000);
            } catch {
                if (signal.aborted) return;
                if (!link || pair.hidden) return reset('tgError');
                show('tgRetry');
                later(connect, 10000);
            }
        }
        async function pull() {
            const saved = localStorage.getItem(storage);
            if (!saved || signal.aborted) return;
            const result = await receive(saved === 'ready' ? '' : saved, add, signal);
            if (signal.aborted) return;
            if (result.status === 'tgExpired') return expire();
            show(result.status);
            localStorage.setItem(storage, result.cursor || 'ready');
            delay = result.status === 'tgAdded' ? 1000 : 5000;
        }
        async function poll() {
            if (signal.aborted) return;
            if (document.hidden) return later(poll, 5000);
            try {
                if (navigator.locks) {
                    await navigator.locks.request(storage, { ifAvailable: true }, (lock) => lock && pull());
                } else await pull();
            } catch {
                if (signal.aborted) return;
                show('tgRetry');
                delay = Math.min(60000, delay * 2);
            }
            later(poll, delay);
        }
        if (mode === 'resume') connected();
        else connect();
    }

    start.onclick = () => run('begin');
    const link = location.hash.match(/^#telegram=([\w.-]+)$/)?.[1];
    if (link) history.replaceState(null, '', location.pathname + location.search);
    try {
        if (localStorage.getItem(storage)) run('resume');
        else if (link) run('begin', link);
    } catch { show('tgError'); }
}
