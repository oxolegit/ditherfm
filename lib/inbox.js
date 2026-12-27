import { get, put, BlobPreconditionFailedError } from '@vercel/blob';
import { getCache } from '@vercel/functions';
import { createHash, randomBytes } from 'node:crypto';

const digest = (s) => createHash('sha256').update(s).digest('hex');
const playlist = (owner) => 'playlists/' + owner + '.json';
const receipt = (code) => 'codes/' + digest(code) + '.json';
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
        async issue(owner) {
            const code = randomBytes(9).toString('base64url');
            const written = await store.write(receipt(code), { owner, expires: Date.now() + 600000 }, null, true);
            if (!written) throw new Error('Could not create code');
            return code;
        },
        async redeem(code) {
            if (!/^[\w-]{12}$/.test(code || '')) return null;
            const key = receipt(code), doc = await store.read(key);
            if (!doc?.data.owner || doc.data.expires <= Date.now()) return null;
            if (!await store.write(key, { used: true }, doc.tag, true)) return null;
            await change(doc.data.owner, (_, exists) => !exists, true);
            return doc.data.owner;
        },
        async add(owner, item) {
            return change(owner, (data) => {
                if (data.recent.includes(item.key) || data.tracks.some((t) => t.key === item.key)) return false;
                data.recent = [...data.recent.slice(-99), item.key];
                data.tracks.push(item);
                data.tracks.sort((a, b) => a.order - b.order);
                return true;
            });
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
