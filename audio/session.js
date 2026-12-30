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
