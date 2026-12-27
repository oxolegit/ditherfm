const storage = 'ditherfm:telegram';
const post = (action, headers, signal) => fetch('/api/telegram', {
    method: 'POST', headers: { 'X-Ditherfm': action, ...headers }, signal,
    cache: 'no-store', redirect: 'error',
});

export async function telegramFile(item, signal) {
    const response = await post('audio', { 'X-Track': item.remote }, signal);
    const type = response.headers.get('Content-Type');
    if (!response.ok || !type?.startsWith('audio/')) throw new Error('Audio unavailable');
    const size = Number(response.headers.get('X-Track-Size'));
    const blob = await response.blob();
    if (!blob.size || (size && blob.size !== size)) throw new Error('Incomplete file');
    return new File([blob], item.filename, { type });
}

export async function removeTelegram(key) {
    const response = await post('remove', { 'X-Track': key });
    if (response.status !== 204) throw new Error('Removal failed');
}

export async function startTelegram(sync, t) {
    const $ = (name) => document.getElementById('tg' + name);
    const start = $('Start'), stop = $('Disconnect'), pair = $('Pair'), form = $('Manual');
    const label = (element, key) => {
        element.dataset.i18n = key;
        element.textContent = t()[key] || '';
    };
    const show = (key) => label($('Status'), key);
    let timer, controller, connected = false;
    function reset(key = '') {
        controller?.abort();
        clearTimeout(timer);
        sync([]);
        connected = false;
        start.hidden = start.disabled = false;
        stop.hidden = pair.hidden = form.hidden = true;
        $('Code').value = '';
        show(key);
    }
    function resume() {
        reset();
        connected = true;
        start.hidden = true;
        stop.hidden = false;
        label(stop, 'tgDisconnect');
        controller = new AbortController();
        show('tgReady');
        poll(controller.signal);
    }
    async function poll(signal) {
        if (signal.aborted) return;
        let delay = 7000;
        if (!document.hidden) {
            try {
                const response = await post('list', {}, signal);
                if (signal.aborted) return;
                if (response.status === 401) {
                    localStorage.removeItem(storage);
                    return reset('tgExpired');
                }
                if (!response.ok) throw new Error('Inbox unavailable');
                const tracks = await response.json();
                if (signal.aborted) return;
                sync(tracks);
                show('tgReady');
            } catch {
                if (signal.aborted) return;
                show('tgRetry');
                delay = 20000;
            }
        }
        if (!signal.aborted) timer = setTimeout(() => poll(signal), delay);
    }
    start.onclick = async () => {
        controller = new AbortController();
        const { signal } = controller;
        start.hidden = true;
        stop.hidden = false;
        label(stop, 'tgCancel');
        show('tgBegin');
        try {
            const response = await post('begin', {}, signal);
            if (signal.aborted) return;
            const username = response.headers.get('X-Bot');
            if (!response.ok || !/^[\w]{5,32}$/.test(username || '')) return reset('tgError');
            pair.href = 'https://t.me/' + username + '?start=link';
            pair.hidden = form.hidden = false;
            show('tgWaiting');
        } catch { if (!signal.aborted) reset('tgError'); }
    };
    form.onsubmit = async (event) => {
        event.preventDefault();
        const code = $('Code').value.trim(), { signal } = controller;
        if (!/^[\w-]{12}$/.test(code)) return show('tgBadCode');
        $('Confirm').disabled = true;
        try {
            const response = await post('connect', { 'X-Code': code }, signal);
            if (signal.aborted) return;
            if (response.status !== 204) return show(response.status === 401 ? 'tgBadCode' : 'tgError');
            localStorage.setItem(storage, crypto.randomUUID());
            resume();
        } catch { if (!signal.aborted) show('tgError'); }
        finally { $('Confirm').disabled = false; }
    };
    stop.onclick = async () => {
        const logout = connected;
        reset();
        if (!logout) return;
        start.disabled = true;
        try {
            localStorage.removeItem(storage);
            await post('disconnect');
        } catch { show('tgError'); }
        finally { start.disabled = false; }
    };
    window.addEventListener('storage', (event) => {
        if (event.key === storage) event.newValue ? resume() : reset();
    });
    if (location.hash.startsWith('#telegram=')) history.replaceState(null, '', location.pathname + location.search);
    try { if (localStorage.getItem(storage)) resume(); } catch {}
}
