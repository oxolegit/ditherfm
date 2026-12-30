const button = (text, callback_data) => ({ text, callback_data });
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function botProfile(ru) {
    const commands = [
        ['start', 'Подключить сайт и получить код', 'Connect the site and get a code'],
        ['playlist', 'Мой плейлист', 'My playlist'],
        ['add', 'Как добавить музыку', 'How to add music'],
        ['background', 'Как слушать в фоне', 'Background playback'],
        ['player', 'Включить получение MP3 с сайта', 'Enable MP3 delivery from the site'],
        ['help', 'Как пользоваться ботом', 'How to use the bot'],
    ].map(([command, russian, english]) => ({ command, description: ru ? russian : english }));
    return {
        commands,
        description: ru
            ? 'Отправляйте сюда треки, чтобы слушать их в своём плейлисте на dither.mslv.space. На сайте можно настроить найткор, бас и реверберацию и получить готовый MP3 в этом чате. Нажмите «Старт», чтобы подключиться.'
            : 'Send audio here to build your private playlist on dither.mslv.space. Adjust speed, bass and reverb on the site and get the finished MP3 in this chat. Tap Start to connect.',
    };
}

export function menu(chat, ru) {
    const tr = (a, b) => ru ? a : b;
    const open = { text: tr('▶ Открыть плеер', '▶ Open player'), url: 'https://dither.mslv.space' };
    const signin = button(tr('Код для входа', 'Sign-in code'), 'start');
    const list = button(tr('Мой плейлист', 'My playlist'), 'playlist');
    const add = button(tr('Как добавить трек', 'Add a track'), 'add');
    const background = button(tr('Слушать в фоне', 'Play in background'), 'background');
    const help = button(tr('Помощь', 'Help'), 'help');
    const enable = button(tr('Получать MP3 в чате', 'Receive MP3s here'), 'player');
    const reply = (text, rows = [[open], [list, help], [signin, background]]) => ({
        method: 'sendMessage', chat_id: chat, text, parse_mode: 'HTML',
        reply_markup: { inline_keyboard: rows }, link_preview_options: { is_disabled: true },
    });
    return {
        reply,
        connect: () => reply(tr('Сначала подключите Telegram на сайте. Нажмите «Код для входа» ниже.',
            'Connect Telegram on the site first. Tap Sign-in code below.'), [[signin], [open, help]]),
        welcome(code) {
            return reply(tr(
                '<b>ditherfm · Ваш личный плейлист</b>\n\n1. Скопируйте код и откройте плеер.\n2. Под плеером нажмите «Подключить Telegram», вставьте код и нажмите «Подключить».\n3. Отправьте сюда аудио до 20 МБ. Оно появится на сайте.\n\nКод на 10 минут. Никому его не передавайте.',
                '<b>ditherfm · Your private playlist</b>\n\n1. Copy the code and open the player.\n2. Select Connect Telegram below the player, paste your code and confirm.\n3. Send audio up to 20 MB here. It will appear on the site.\n\nThis code expires in 10 minutes. Keep it private.'
            ) + '\n\n<code>' + code + '</code>', [
                [{ text: tr('Скопировать код', 'Copy code'), copy_text: { text: code } }],
                [open], [list, help], [add, background],
            ]);
        },
        help: () => reply(tr(
            '<b>Как пользоваться ditherfm</b>\n\nПодключите сайт по коду один раз на каждом устройстве. Отправляйте музыку в этот чат.\n\nНа сайте выберите трек и нажмите «Играть». В разделе «Звук» можно включить Nightcore, изменить скорость и добавить бас.\n\nЧтобы получить MP3, выберите «Слушать в фоне» → «Отправить в Telegram».',
            '<b>Using ditherfm</b>\n\nConnect once per device with a code. Send your music here.\n\nChoose a track on the site and press Play. In Sound, select Nightcore, adjust the speed or add bass.\n\nFor an MP3, choose Play in background → Send to Telegram.'
        ), [[open], [signin, list], [add, background], [enable]]),
        add: () => reply(tr(
            '<b>Как добавить трек</b>\n\nПодключите Telegram на сайте, затем прикрепите сюда аудиофайл до 20 МБ или запишите голосовое сообщение. Подойдут MP3, WAV, FLAC, M4A и OGG.\n\nОтправляйте сам файл. Ссылки на музыку не импортируются.',
            '<b>Adding music</b>\n\nConnect Telegram on the site, then attach audio up to 20 MB here or record a voice message. MP3, WAV, FLAC, M4A and OGG work.\n\nSend the file itself. Music links cannot be imported.'
        )),
        background: () => reply(tr(
            '<b>С заблокированным экраном</b>\n\nНа iPhone откройте сайт в Safari. Добавьте хотя бы два трека и нажмите «Весь плейлист в фоне» под списком. Дождитесь подготовки и нажмите ▶. Теперь можно заблокировать экран. «Повтор» запускает плейлист по кругу.\n\nДля одной песни выберите «Слушать в фоне». Чтобы слушать прямо в Telegram, нажмите на сайте «Отправить в Telegram» и дождитесь MP3.',
            '<b>With your screen locked</b>\n\nOn iPhone, open the site in Safari. Add at least two tracks and choose Play playlist in background under the list. Wait for preparation and press ▶ before locking the screen. Repeat loops the playlist.\n\nFor one song, select Play in background. To listen in Telegram, tap Send to Telegram on the site and wait for the MP3.'
        ), [[open], [enable], [list, help]]),
        saved: name => reply(tr('Добавлено в плейлист', 'Added to your playlist') + '\n<b>' + escape(name) + '</b>',
            [[open, list], [background, help]]),
        playlist(tracks, requested) {
            const count = tracks.length, page = Math.min(requested, Math.max(0, Math.ceil(count / 10) - 1));
            const first = page * 10;
            const lines = tracks.slice(first, first + 10).map(({ name }, i) => (first + i + 1) + '. ' + escape(Array.from(name).slice(0, 60).join('')));
            const nav = [];
            if (page) nav.push(button('← ' + (first - 9) + '–' + first, 'page:' + (page - 1)));
            if (first + 10 < count) nav.push(button((first + 11) + '–' + Math.min(count, first + 20) + ' →', 'page:' + (page + 1)));
            const text = count ? '<b>' + tr('Мой плейлист', 'My playlist') + ' · ' + count + '</b>\n\n' + lines.join('\n')
                : tr('Плейлист пуст. Прикрепите сюда первый трек до 20 МБ.', 'Your playlist is empty. Attach your first track up to 20 MB here.');
            return reply(text, [...(nav.length ? [nav] : []), [open], [add, background], [help]]);
        },
    };
}
