# ditherfm

https://dither.mslv.space

A music visualizer in the spirit of MilkDrop and projectM, drawn with two-color dithering. Drop an mp3 onto the page, turn on nightcore and watch. Processing and rendering run in the browser. Sending a finished MP3 to Telegram is optional.

![ditherfm](og.png)

## Features

- **Nightcore.** Speed and pitch change together, like real nightcore. Modes: Original, Nightcore (×1.25), Hyper (×1.4), Daycore (×0.8 with reverb) and manual: speed 0.5–2×, bass boost up to 12 dB, reverb. A limiter on the output keeps the bass from clipping.
- **MilkDrop-style visuals.** Each frame is the previous frame passed through a zoom, rotation and warp field with decay; a waveform or spectrum, pulsing shapes and a border are drawn on top. Seven wave modes: circle, oscilloscope, stereo XY, two lines, spectrum, spiral, radial spectrum.
- **Presets.** Fifteen hand-made ones and endlessly many generated from a seed. Presets switch on a strong beat, parameters blend smoothly, and the image flows from the old preset into the new one. The lock keeps the current one.
- **Dithering.** Bayer 2/4/8, blue noise, IGN, dot and line halftone, threshold — right in the shader, with no flicker in motion. Pixel size from 1 to 8.
- **Palettes.** Eight two-color pairs from [bitmap](https://bitmap.mslv.space) plus custom colors.
- **Playlist.** Multiple files, advance to the next track, repeat.
- **WAV and MP3 export.** Save the current track with the same speed, bass and reverb settings as playback. Choose 16-bit WAV or 320 kbps stereo MP3. MP3 encoding runs locally in a background worker.
- **Video export.** The current track with its visuals, rendered frame by frame: the sound goes through the same chain as the WAV, each frame is drawn from it and encoded with WebCodecs at constant quality (H.264, HEVC or AV1, whatever the browser offers) into MP4. 1920×1080 at 60 fps on a computer and 1080×1920 on a phone by default; the frame rate is steady on any machine. The radio, and browsers without WebCodecs, record live with MediaRecorder instead.
- **Lo-fi FM.** A shared generative radio: songs are written from a seed and synthesised in the browser, and what plays is a function of UTC time, so every listener hears the same bar at the same moment. Bass, reverb and the visuals apply; speed stays at ×1 to keep the air in sync.
- **Volume** and a mute button. Volume and mute affect only playback. The visuals and exported files stay at full level.
- **Fullscreen**, Media Session (media keys), interface in Russian and English, settings are remembered.

![Visualisation recording](docs/demo.gif)

Hotkeys: Space — pause, ← → — seek, ↑ ↓ — track, − + — volume, M — mute, N — next preset, R — random, L — lock, F — fullscreen.

Requires a browser with WebGL2 for visuals. Audio processing runs on the device. The optional Telegram inbox streams files you send to your bot through a Vercel Function.

## Listening on mobile

Play a track and use the system media controls where available. To play a single mix independently of Web Audio, select **Play in background**, wait for the local MP3 render, then press Play in the native player. Keep the tab open. Background playback depends on the browser and OS. Returning to the playlist pauses the mix and restores the corresponding position in the original track. Telegram track selection and position are saved per tab.

For two or more tracks, choose **Play playlist in background** below the queue. Leave the tab open during preparation. The browser processes the current queue one song at a time with the selected effects, fetching any remaining Telegram tracks. It produces one continuous 192 kbps MP3 (about 86 MB per hour) so transitions need no JavaScript. Playback starts at the selected track. Previous and Next jump between songs, and Repeat loops the entire mix. Prepare it again to include new songs or changes to effects.

**Send to Telegram** uploads that rendered MP3 (up to 49 MB) to a temporary private Vercel Blob and sends it to your linked bot chat. The server deletes the copy after the delivery attempt. Unfinished uploads expire after one day. The private playlist stores the chat ID supplied by Telegram. For older accounts, send the bot `/player` once or send a new track to enable delivery. The browser cannot choose another recipient.

## Processing directly in Telegram

Open [@ditherfmbot](https://t.me/ditherfmbot) and send an audio file or voice message up to 20 MB in the private chat. Choose Nightcore, Hyper, Slowed + Reverb, Bass Boost, Original or Customize. The bot returns a 192 kbps MP3 to that same chat. Use **Another effect** to process the original again. No browser sign-in is required.

The server runs FFmpeg on the selected upload, deletes the temporary input after processing and sends the output from memory. Chat-only Telegram file references expire after 24 hours. Linked accounts keep the original in their private website playlist. Select a track number in /playlist to process it again. The bot runs one conversion per account at a time and limits MP3 output to 49 MB. Server effects approximate the browser presets.

## Personal Telegram playlists

Each Telegram account has a separate saved playlist. Each browser signs in with a one-time code delivered to the owner's private bot chat.

1. Click **Connect Telegram** below the player on the site.
2. Click **Open bot** and press **Start** or send `/link` in the private chat.
3. Enter the code on the site within ten minutes. Keep it private. The browser stays signed in for 90 days via an HttpOnly cookie.
4. Send audio, voice messages or audio documents up to 20 MB to the bot. New tracks appear automatically. Press Play to start the first one.

The [Telegram webhook](https://core.telegram.org/bots/api#setwebhook) receives messages even while the player is closed. Vercel Blob stores private playlist metadata including titles and Telegram file identifiers. The player checks for changes every seven seconds while visible and fetches the selected recording from Telegram. Removing a Telegram track updates the saved playlist on all devices. Disconnecting clears the current browser's Telegram entries but keeps the saved playlist. Local files stay in the current tab.

### Deploying the bot

The private chat menu provides audio processing, sign-in, a paginated playlist and background playback instructions. Install the optional platform packages for FFmpeg. The Vercel Function uses a 300-second timeout for background conversion and delivery. Run the registration command below after deploying these changes to enable callback queries and configure the Russian and English commands.

Use Node.js 22+ and `npm ci`. Create a dedicated bot with [BotFather](https://t.me/BotFather), add `TELEGRAM_BOT_TOKEN` as a sensitive Production variable and connect a private Vercel Blob store with `BLOB_READ_WRITE_TOKEN`. Set the same bot token in your ignored local `.env.local` for webhook registration. Check the trusted domain in `tools/telegram-webhook.js` before deploying a fork. After deploying the API, run `npm run telegram:webhook` once. Repeat registration after rotating the token. Never expose the token or webhook secret.

## Running

The basic player uses static ES modules with no build step. For local testing without Telegram, serve a clean checkout that contains no secrets.

```sh
npx serve .
```

![Player interface](docs/interface.png)

Browser-free checks include audio, export, playlists, visual presets and a simulated Telegram inbox.

```sh
npm test
```

## How it works

| File | What it does |
| --- | --- |
| `audio/engine.js` | playback: speed without pitch correction → bass shelf → reverb → limiter |
| `audio/features.js` | bass / mid / treb relative to average, smoothed versions, beats, waveform, spectrum |
| `audio/playlist.js` | track queue |
| `audio/wav.js` | offline track rendering, WAV encoding and MP3 worker dispatch |
| `audio/mp3.js`, `audio/mp3-worker.js` | block-based MP3 encoding in a worker |
| `vendor/mp3-encoder.js` | [wasm-media-encoders](https://github.com/arseneyr/wasm-media-encoders) 0.7.0 (MIT), MP3 only, with [LAME](https://lame.sourceforge.io/) 3.100 ([license and sources](vendor/mp3-encoder.LICENSE)) |
| `audio/lofi.js` | lo-fi FM: songs from a seed, the UTC schedule, synths and the scheduler |
| `viz/gl.js` | WebGL2 wrappers: programs, buffers, ping-pong |
| `viz/pipeline.js` | frame: feedback warp → wave → two-color dithering |
| `viz/dither.js` | dithering thresholds in GLSL |
| `viz/presets.js` | hand-made presets |
| `viz/random.js` | preset from a seed |
| `viz/director.js` | preset switching and transitions |
| `viz/record.js` | video recording: canvas and sound to MP4 / WebM |
| `viz/offline.js` | frame-by-frame video: offline sound, visuals per frame, WebCodecs, MP4 |
| `audio/analysis.js` | what an AnalyserNode would report, computed from a rendered buffer |
| `vendor/mp4-muxer.js` | [mp4-muxer](https://github.com/Vanilagy/mp4-muxer) 5.2.2 by Vanilagy, MIT |
| `gen/rng.js`, `gen/bluenoise.js` | seed generator and blue noise map from bitmap |
| `app.js`, `i18n.js` | interface and translations |
| `tools/og.html` | page used to capture `og.png` |

### Custom preset

A preset is an object in `viz/presets.js`: base parameters (`zoom`, `rot`, `warp`, `decay`, `waveMode`, `shapeSides`… — the full list is in `DEFAULT_PARAMS` in `viz/pipeline.js`), a `frame(p, a, t, s)` function that moves parameters with the music every frame (`a.bass`, `a.mid_att`, `a.beat`…), and an optional `warp` — a GLSL string executed for every pixel, like per-pixel code in MilkDrop:

```js
{
    id: 'ripples', name: 'Ripples',
    base: { decay: 0.96, waveMode: 0 },
    frame(p, a, t) { p.q1 = 0.4 + a.bass_att; },
    warp: 'zoom += 0.035 * q1 * sin(rad * 22.0 - time * 4.0);',
}
```

## License

[MIT with Attribution](LICENSE) © 2026 oxolegit. Public use requires a visible link to this repository: https://github.com/oxolegit/ditherfm
