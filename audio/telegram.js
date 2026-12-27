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
    const link = location.hash.match(/^#telegram=([\w.-]+)$/)?.[1];
    if (link) history.replaceState(null, '', location.pathname + location.search);
    if (!link) {
        try { if (!localStorage.getItem(storage)) return; } catch { return; }
    }
    const box = document.getElementById('telegram'), status = document.getElementById('tgStatus');
    const controller = new AbortController();
    const { signal } = controller;
    let timer, delay = 5000;
    const show = (key) => {
        status.dataset.i18n = key;
        status.textContent = t()[key];
    };
    box.hidden = false;
    window.addEventListener('storage', (event) => {
        if (event.key === storage && !event.newValue) {
            controller.abort();
            clearTimeout(timer);
            box.hidden = true;
        }
    });
    document.getElementById('tgDisconnect').onclick = async () => {
        controller.abort();
        clearTimeout(timer);
        localStorage.removeItem(storage);
        box.hidden = true;
        await post('disconnect').catch(() => {});
    };
    async function connect() {
        try {
            const response = await post('connect', { 'X-Link': link }, signal);
            const pair = document.getElementById('tgPair');
            if (response.status === 202) {
                const username = response.headers.get('X-Bot');
                if (!/^[\w]{5,32}$/.test(username)) return show('tgError');
                pair.href = 'https://t.me/' + username + '?start=' + link.split('.')[0];
                pair.hidden = false;
                show('tgWaiting');
                timer = setTimeout(connect, 5000);
                return;
            }
            pair.hidden = true;
            if (response.status !== 204) return show(response.status === 401 ? 'tgExpired' : 'tgError');
            localStorage.setItem(storage, 'ready');
            show('tgReady');
            await poll();
        } catch {
            if (!signal.aborted) {
                show('tgRetry');
                timer = setTimeout(connect, 10000);
            }
        }
    }

    async function pull() {
        const saved = localStorage.getItem(storage);
        if (!saved || signal.aborted) return;
        const result = await receive(saved === 'ready' ? '' : saved, add, signal);
        if (signal.aborted) return;
        show(result.status);
        if (result.status === 'tgExpired') {
            localStorage.removeItem(storage);
            return;
        }
        localStorage.setItem(storage, result.cursor || 'ready');
        delay = result.status === 'tgAdded' ? 1000 : 5000;
    }
    async function poll() {
        if (signal.aborted || !localStorage.getItem(storage)) return;
        if (document.hidden) {
            timer = setTimeout(poll, 5000);
            return;
        }
        try {
            if (navigator.locks) {
                await navigator.locks.request(storage, { ifAvailable: true }, (lock) => lock && pull());
            } else await pull();
        } catch {
            if (signal.aborted) return;
            show('tgRetry');
            delay = Math.min(60000, delay * 2);
        }
        if (!signal.aborted && localStorage.getItem(storage)) timer = setTimeout(poll, delay);
    }
    if (link) return connect();
    show('tgReady');
    await poll();
}
