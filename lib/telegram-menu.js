const button = (text, callback_data) => ({ text, callback_data });
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function botProfile(ru) {
    const commands = [
        ['start', 'Главное меню', 'Main menu'],
        ['add', 'Загрузить и обработать трек', 'Upload and process a track'],
        ['playlist', 'Мой плейлист с сайта', 'My website playlist'],
        ['link', 'Получить код для сайта', 'Get a website sign-in code'],
        ['background', 'Как слушать в фоне', 'Background playback'],
        ['player', 'Включить получение MP3 с сайта', 'Enable MP3 delivery from the site'],
        ['help', 'Как пользоваться ботом', 'How to use the bot'],
    ].map(([command, russian, english]) => ({ command, description: ru ? russian : english }));
    return {
        commands,
        description: ru
            ? 'Отправьте трек или голосовое сообщение, выберите эффект кнопкой и получите MP3 в этом чате. Nightcore, Hyper, Slowed + Reverb, усиление баса и ручные настройки. До 20 МБ. Сайт подключать необязательно.'
            : 'Send a track or voice note, tap an effect and get your MP3 right here. Nightcore, Hyper, Slowed + Reverb, bass boost and custom settings. Up to 20 MB. No website sign-in needed.',
    };
}

export function menu(chat, ru) {
    const tr = (a, b) => ru ? a : b;
    const open = { text: tr('▶ Открыть плеер', '▶ Open player'), url: 'https://dither.mslv.space' };
    const signin = button(tr('Код для сайта', 'Sign-in code'), 'link');
    const list = button(tr('Мой плейлист', 'My playlist'), 'playlist');
    const add = button(tr('📎 Загрузить трек', '📎 Upload track'), 'add');
    const background = button(tr('Слушать в фоне', 'Background play'), 'background');
    const help = button(tr('Помощь', 'Help'), 'help');
    const home = button(tr('Меню', 'Menu'), 'home');
    const enable = button(tr('Получать MP3 с сайта', 'Receive MP3s from site'), 'player');
    const reply = (text, rows = [[add], [list, help], [open, signin]]) => ({
        method: 'sendMessage', chat_id: chat, text, parse_mode: 'HTML',
        reply_markup: { inline_keyboard: rows }, link_preview_options: { is_disabled: true },
    });
    const label = track => '<b>' + escape(track.name) + '</b>';
    const again = track => button(tr('Другой эффект', 'Another effect'), 'fx:' + track.order);
    return {
        reply,
        unavailable: () => reply(tr('Обработка в чате временно недоступна. Можно обработать файл в плеере на сайте.',
            'Chat processing is temporarily unavailable. You can still process the file on the site.'), [[open], [home]]),
        home: () => reply(tr(
            '<b>ditherfm · Музыка в Telegram</b>\n\nПришлите аудио до 20 МБ или запишите голосовое сообщение. Выберите эффект кнопкой, и я верну MP3 в этот чат.\n\nСайт нужен только для синхронизации плейлиста и визуализации.',
            '<b>ditherfm · Music in Telegram</b>\n\nSend audio up to 20 MB or record a voice note. Tap an effect and I’ll send the MP3 back here.\n\nThe site is optional for playlist sync and visuals.'
        ), [[add], [list, background], [signin, open], [help]]),
        connect: () => reply(tr('Для плейлиста подключите сайт по коду. Для обработки просто пришлите аудио в этот чат.',
            'Connect the site for playlist sync. To process a track, just send audio here.'), [[add], [signin, open], [home]]),
        welcome(code) {
            return reply(tr(
                '<b>Подключение сайта</b>\n\nСкопируйте код и откройте плеер. Под плеером нажмите «Подключить Telegram», вставьте код и нажмите «Подключить». Все новые треки из чата появятся на сайте.\n\nКод на 10 минут. Никому его не передавайте.',
                '<b>Connect the website</b>\n\nCopy the code and open the player. Select Connect Telegram below the player, paste your code and confirm. New uploads will appear on the site.\n\nThis code expires in 10 minutes. Keep it private.'
            ) + '\n\n<code>' + code + '</code>', [
                [{ text: tr('Скопировать код', 'Copy code'), copy_text: { text: code } }],
                [open], [list, help], [add, background],
            ]);
        },
        help: () => reply(tr(
            '<b>Как получить MP3</b>\n\n1. Нажмите на скрепку и отправьте аудио до 20 МБ.\n2. Под треком выберите Nightcore, Hyper, Slowed + Reverb или Bass Boost. Можно настроить звук вручную.\n3. Дождитесь MP3 и нажмите ▶. «Другой эффект» снова обработает оригинал.\n\nЕсли подключён сайт, оригинал попадёт в ваш плейлист.',
            '<b>Get an MP3</b>\n\n1. Use the paperclip to send audio up to 20 MB.\n2. Tap Nightcore, Hyper, Slowed + Reverb or Bass Boost, or customize the sound.\n3. Wait for the MP3 and press ▶. Another effect uses your original file.\n\nIf the site is connected, the original is added to your playlist.'
        ), [[add], [signin, list], [open, background], [enable], [home]]),
        add: () => reply(tr(
            '<b>📎 Прикрепите трек к сообщению</b>\n\nНажмите скрепку рядом с полем ввода → «Файл» или «Музыка». Можно также переслать аудио или записать голосовое.\n\nДо 20 МБ · MP3, M4A, FLAC, WAV, OGG, OPUS. Нужен сам файл. После отправки появятся кнопки эффектов.',
            '<b>📎 Attach your track</b>\n\nTap the paperclip next to the message field and choose File or Music. You can also forward audio or record a voice note.\n\nUp to 20 MB · MP3, M4A, FLAC, WAV, OGG, OPUS. Send a file to see the effect buttons.'
        ), [[list, home]]),
        background: () => reply(tr(
            '<b>С заблокированным экраном</b>\n\nДля одного трека отправьте сюда файл, выберите эффект и включите полученный MP3 прямо в Telegram.\n\nДля очереди откройте сайт в Safari. Добавьте хотя бы два трека и нажмите «Весь плейлист в фоне». Дождитесь подготовки и нажмите ▶ перед блокировкой экрана.',
            '<b>With your screen locked</b>\n\nFor one song, send a file here, tap an effect and play the returned MP3 in Telegram.\n\nFor a queue, open the site in Safari. Add at least two tracks and choose Play playlist in background. Wait for preparation and press ▶ before locking the screen.'
        ), [[add], [open], [list, home]]),
        effects(track, saved) {
            const run = (text, preset) => button(text, 'run:' + track.order + ':' + preset);
            const note = saved ? tr('В плейлисте на сайте', 'Saved in your playlist')
                : tr('Кнопки доступны 24 часа', 'Available for 24 hours');
            return reply(label(track) + '\n' + note + tr('\n\nВыберите эффект. Я пришлю MP3 сюда.', '\n\nTap an effect to receive your MP3.'), [
                [run('Nightcore ×1.25', 'night'), run('Hyper ×1.4', 'hyper')],
                [run('Slowed + Reverb ×0.8', 'slow'), run('Bass Boost', 'bass')],
                [button(tr('⚙ Настроить вручную', '⚙ Customize'), 'set:' + track.order + ':125.4.10')],
                [run(tr('Оригинал → MP3', 'Original → MP3'), 'original'), home],
            ]);
        },
        tune(track, { speed, bass, room }) {
            const data = (s, b, r) => track.order + ':' + [s, b, r].join('.');
            const set = (text, s, b, r) => button(text, 'set:' + data(s, b, r));
            const value = text => button(text, 'value');
            return reply(label(track) + tr('\n\nМеняйте значения кнопками − и +. Скорость меняется вместе с высотой тона.', '\n\nAdjust with − and +. Speed and pitch change together.'), [
                [set('−', Math.max(50, speed - 5), bass, room), value(tr('Скорость ', 'Speed ') + '×' + (speed / 100).toFixed(2)), set('+', Math.min(200, speed + 5), bass, room)],
                [set('−', speed, Math.max(0, bass - 1), room), value(tr('Бас +', 'Bass +') + bass + ' dB'), set('+', speed, Math.min(12, bass + 1), room)],
                [set('−', speed, bass, Math.max(0, room - 10)), value(tr('Реверб ', 'Reverb ') + room + '%'), set('+', speed, bass, Math.min(100, room + 10))],
                [button(tr('▶ Сделать MP3', '▶ Make MP3'), 'run:' + data(speed, bass, room))],
                [button(tr('← Эффекты', '← Effects'), 'back:' + track.order), home],
            ]);
        },
        missing: () => reply(tr('Трек удалён или срок действия кнопок истёк. Отправьте аудио ещё раз.', 'This track was removed or expired. Please send it again.'), [[add, home]]),
        busy: () => reply(tr('Трек уже обрабатывается. Дождитесь результата и попробуйте ещё раз.', 'A track is processing. Wait for it to finish and try again.'), [[home]]),
        processing: (track, effect) => reply(label(track) + '\n' + effect.title + tr(' · Готовлю MP3…', ' · Making MP3…'), []),
        done: (track, effect) => reply(label(track) + '\n✓ ' + effect.title + tr(' · MP3 отправлен', ' · MP3 sent'), [[again(track), home]]),
        failed: (track, large) => reply(label(track) + '\n' + (large
            ? tr('MP3 больше 49 МБ. Выберите более короткий трек.', 'MP3 exceeds 49 MB. Choose a shorter track.')
            : tr('Не удалось обработать или отправить трек. Проверьте файл и попробуйте ещё раз.', 'Could not process or send this track. Check the file and try again.')), [[again(track)], [add, home]]),
        resultKeys: track => ({ inline_keyboard: [[again(track), add], [home]] }),
        playlist(tracks, requested) {
            const count = tracks.length, page = Math.min(requested, Math.max(0, Math.ceil(count / 10) - 1));
            const first = page * 10;
            const lines = tracks.slice(first, first + 10).map(({ name }, i) => (first + i + 1) + '. ' + escape(Array.from(name).slice(0, 60).join('')));
            const nav = [];
            if (page) nav.push(button('← ' + (first - 9) + '–' + first, 'page:' + (page - 1)));
            if (first + 10 < count) nav.push(button((first + 11) + '–' + Math.min(count, first + 20) + ' →', 'page:' + (page + 1)));
            const text = count ? '<b>' + tr('Мой плейлист', 'My playlist') + ' · ' + count + '</b>\n\n' + lines.join('\n')
                : tr('Плейлист пуст. Прикрепите сюда первый трек до 20 МБ.', 'Your playlist is empty. Attach your first track up to 20 MB here.');
            const picks = tracks.slice(first, first + 10).map((track, i) => button(String(first + i + 1), 'fx:' + track.order));
            const rows = [picks.slice(0, 5), picks.slice(5), nav].filter(row => row.length);
            return reply(text + (count ? tr('\n\nНажмите номер трека для обработки.', '\n\nTap a number to process that track.') : ''),
                [...rows, [open], [add, background], [home]]);
        },
    };
}
