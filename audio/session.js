// Support varies by browser, even between individual Media Session actions.
export function bindMediaKeys(session, handlers) {
    if (!session) return;
    for (const [action, handler] of Object.entries(handlers)) {
        try { session.setActionHandler(action, handler); } catch {}
    }
}

export function updatePosition(session, audio) {
    if (!session?.setPositionState) return;
    try {
        if (!audio || !(audio.duration > 0) || !Number.isFinite(audio.duration)) {
            session.setPositionState();
            return;
        }
        session.setPositionState({
            duration: audio.duration,
            playbackRate: audio.playbackRate || 1,
            position: Math.max(0, Math.min(audio.currentTime || 0, audio.duration)),
        });
    } catch {}
}

// Only Telegram items have a stable identity across page reloads. Keep each tab's
// position separate and never apply a time from another track or another account.
export function checkpoint(item, audio) {
    if (!item?.remote || !Number.isFinite(audio.currentTime) || !Number.isFinite(audio.duration)) return null;
    const position = audio.ended || audio.currentTime >= audio.duration - 1 ? 0 : audio.currentTime;
    return { key: item.remote, position: Math.max(0, position) };
}

export function restoreSelection(playlist, saved) {
    if (!saved?.key || !Number.isFinite(saved.position) || saved.position < 0) return 0;
    const index = playlist.items.findIndex((item) => item.remote === saved.key);
    if (index < 0) return 0;
    playlist.select(index);
    return saved.position;
}

// Chapter boundaries use rendered seconds. The editor uses source seconds.
export function chapterAt(chapters, time, rate) {
    let index = 0;
    while (index + 1 < chapters.length && time >= chapters[index + 1].start) index++;
    const { item, start, duration } = chapters[index];
    return { index, item, duration, currentTime: Math.max(0, Math.min(duration, (time - start) * rate)) };
}

export function chapterStep(chapters, time, direction, loop) {
    const { index, currentTime } = chapterAt(chapters, time, 1);
    if (direction < 0 && currentTime > 3) return chapters[index].start;
    const next = index + direction;
    if (loop) return chapters[(next + chapters.length) % chapters.length].start;
    return chapters[next]?.start ?? (direction < 0 ? 0 : null);
}
