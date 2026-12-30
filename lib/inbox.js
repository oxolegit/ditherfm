import { get, put, BlobPreconditionFailedError } from '@vercel/blob';
import { getCache } from '@vercel/functions';
import { createHash, randomBytes } from 'node:crypto';

const digest = (s) => createHash('sha256').update(s).digest('hex');
const playlist = (owner) => 'playlists/' + owner + '.json';
const receipt = (code) => 'codes/' + digest(code) + '.json';
const temporaryTrack = (key) => 'bot/tracks/' + key + '.json';
const job = (owner) => 'bot/jobs/' + owner + '.json';
const access = 'private';

export const blobs = {
    async read(key) {
        const response = await get(key, { access, useCache: false });
        if (!response) return null;
        return { data: await new Response(response.stream).json(), tag: response.blob.etag };
    },
    async write(key, data, tag, temporary = false) {
        try {
            await put(key, JSON.stringify(data), {
                access, addRandomSuffix: false, contentType: 'application/json',
                ...(tag ? { ifMatch: tag, allowOverwrite: true } : {}),
                ...(temporary ? { ttlDays: 1 } : {}),
            });
            return true;
        } catch (error) {
            if (error instanceof BlobPreconditionFailedError) return false;
            if (!tag && await this.read(key)) return false;
            throw error;
        }
    },
};

// One private document per account. Only the server knows the Telegram file IDs.
// Compare-and-swap prevents an import and a deletion from losing each other's changes.
export function createInbox(store = blobs, cache = getCache()) {
    async function read(owner) {
        const key = playlist(owner);
        try {
            const cached = await cache.get(key);
            if (cached) return cached;
        } catch {}
        const doc = await store.read(key);
        if (!doc) return null;
        try { await cache.set(key, doc.data, { ttl: 120 }); } catch {}
        return doc.data;
    }
    async function change(owner, update, create = false) {
        const key = playlist(owner);
        for (let attempt = 0; attempt < 5; attempt++) {
            const doc = await store.read(key);
            if (!doc && !create) return null;
            const data = doc?.data || { tracks: [], recent: [] };
            if (!update(data, !!doc)) return data;
            if (!await store.write(key, data, doc?.tag)) continue;
            try { await cache.delete(key); } catch {}
            return data;
        }
        throw new Error('Concurrent playlist update');
    }
    return {
        read,
        async issue(owner, chat) {
            const code = randomBytes(9).toString('base64url');
            const written = await store.write(receipt(code), { owner, chat, expires: Date.now() + 600000 }, null, true);
            if (!written) throw new Error('Could not create code');
            return code;
        },
        async redeem(code) {
            if (!/^[\w-]{12}$/.test(code || '')) return null;
            const key = receipt(code), doc = await store.read(key);
            if (!doc?.data.owner || doc.data.expires <= Date.now()) return null;
            if (!await store.write(key, { used: true }, doc.tag, true)) return null;
            await change(doc.data.owner, (data, exists) => {
                if (exists && data.chat === doc.data.chat) return false;
                data.chat = doc.data.chat;
                return true;
            }, true);
            return doc.data.owner;
        },
        async enablePlayer(owner, chat) {
            return change(owner, (data) => {
                if (data.chat === chat) return false;
                data.chat = chat;
                return true;
            });
        },
        async add(owner, item, chat) {
            return change(owner, (data) => {
                if (data.recent.includes(item.key) || data.tracks.some((t) => t.key === item.key)) return false;
                data.recent = [...data.recent.slice(-99), item.key];
                if (chat) data.chat = chat;
                data.tracks.push(item);
                data.tracks.sort((a, b) => a.order - b.order);
                return true;
            });
        },
        // A chat-only upload isn't a website login or a permanent playlist entry.
        // Keep only its Telegram reference, never the audio, for up to one day.
        async rememberUpload(owner, track) {
            await store.write(temporaryTrack(track.key), {
                owner, track, expires: Date.now() + 86400000,
            }, null, true);
        },
        async findUpload(owner, key) {
            const library = await store.read(playlist(owner));
            const track = library?.data.tracks.find(item => item.key === key);
            if (track) return { track, saved: true };
            const item = (await store.read(temporaryTrack(key)))?.data;
            if (item?.owner === owner && item.expires > Date.now()) return { track: item.track, saved: false };
            return null;
        },
        async claimJob(owner, queryId) {
            const path = job(owner);
            const current = await store.read(path);
            const recent = current?.data.recent || [];
            if (recent.includes(queryId)) return 'duplicate';
            if (current?.data.until > Date.now()) return 'busy';
            const data = { recent: [...recent.slice(-19), queryId], until: Date.now() + 300000 };
            return await store.write(path, data, current?.tag, true) ? 'start' : 'busy';
        },
        async finishJob(owner, queryId) {
            const path = job(owner);
            const current = await store.read(path);
            if (current?.data.recent.at(-1) !== queryId) return;
            await store.write(path, { ...current.data, until: 0 }, current.tag, true);
        },
        async reserveMix(owner, size) {
            const id = randomBytes(18).toString('base64url');
            const data = await change(owner, (data) => {
                if (!data.chat || Date.now() - data.mix?.created < 15000) return false;
                data.mix = { id, size, created: Date.now() };
                return true;
            });
            if (!data?.chat) return { status: 409 };
            return data.mix?.id === id ? { id } : { status: 429 };
        },
        async takeMix(owner, id) {
            // Claim once with the same conditional write used for playlist updates.
            const claim = randomBytes(12).toString('base64url');
            const data = await change(owner, (data) => {
                if (!id || data.mix?.id !== id || data.mix.created < Date.now() - 600000) return false;
                delete data.mix.id;
                data.mix.claim = claim;
                return true;
            });
            if (data?.mix?.claim !== claim) return null;
            return { chat: data.chat, size: data.mix.size };
        },
        async remove(owner, key) {
            return change(owner, (data) => {
                const index = data.tracks.findIndex((t) => t.key === key);
                if (index < 0) return false;
                data.tracks.splice(index, 1);
                return true;
            });
        },
    };
}
