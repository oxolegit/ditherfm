import { execFile, spawn } from 'node:child_process';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { path as ffmpeg } from '@seankit/ffmpeg';

const maxOutput = 49000000;
let ready;

// Check the platform binary once per function instance before prompting for an upload.
export function converterReady() {
    if (!ffmpeg) return false;
    return ready ??= new Promise(resolve => {
        execFile(ffmpeg, ['-version'], { timeout: 5000, windowsHide: true, env: {} }, error => resolve(!error));
    });
}

function graph({ speed, bass, room }) {
    // Resampling without pitch compensation gives the same speed/pitch
    // relationship as the site's player. A short fading noise IR adds space.
    const input = '[0:a:0]aresample=44100,aformat=channel_layouts=stereo,asetrate='
        + 441 * speed + ',aresample=44100,bass=f=150:g=' + bass;
    const limiter = 'alimiter=limit=0.93:level=false:latency=true[out]';
    if (!room) return input + ',' + limiter;
    const wet = room / 100;
    return input + ',apad=pad_dur=2.6,asplit=2[dry][in];'
        + 'anoisesrc=r=44100:d=2.6:seed=404,afade=t=out:d=2.6:curve=cub[ir];'
        + '[in][ir]afir=irfmt=mono:irnorm=2:minp=1024[wet];'
        + '[dry][wet]amix=inputs=2:normalize=0:weights=\'' + (1 - 0.45 * wet) + ' ' + (0.9 * wet) + '\',' + limiter;
}

function encode(fd, settings) {
    return new Promise((resolve, reject) => {
        // A seekable descriptor supports M4A with metadata at the end. The
        // demuxer cannot open paths, playlists or network resources.
        const child = spawn(ffmpeg, [
            '-hide_banner', '-nostdin', '-loglevel', 'error', '-max_alloc', '67108864',
            '-threads', '1', '-filter_complex_threads', '1',
            '-protocol_whitelist', 'fd', '-format_whitelist', 'mp3,flac,wav,aac,ogg,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm',
            '-i', 'fd:', '-filter_complex', graph(settings),
            '-map', '[out]', '-map_metadata', '-1', '-map_chapters', '-1',
            '-c:a', 'libmp3lame', '-b:a', '192k', '-f', 'mp3', 'pipe:1',
        ], {
            stdio: [fd, 'pipe', 'ignore'], windowsHide: true, env: {},
            timeout: 90000, killSignal: 'SIGKILL',
        });
        const chunks = [];
        let size = 0;
        child.on('error', reject);
        child.stdout.on('data', chunk => {
            size += chunk.length;
            if (size > maxOutput) child.kill('SIGKILL');
            else chunks.push(chunk);
        });
        child.on('close', code => {
            if (size > maxOutput) return reject(new RangeError('MP3 too large'));
            if (code !== 0 || size < 128) return reject(new Error('Audio conversion failed'));
            resolve(new Blob(chunks, { type: 'audio/mpeg' }));
        });
    });
}

export async function convertAudio(bytes, settings) {
    if (!ffmpeg) throw new Error('Missing FFmpeg');
    const directory = await mkdtemp(join(tmpdir(), 'ditherfm-'));
    try {
        const path = join(directory, 'audio');
        await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
        const input = await open(path, 'r');
        try {
            return await encode(input.fd, settings);
        } finally {
            await input.close();
        }
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}
