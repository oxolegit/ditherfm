import { hookSecret, telegram } from '../lib/telegram.js';
import { botProfile } from '../lib/telegram-menu.js';

const token = process.env.TELEGRAM_BOT_TOKEN;
const url = 'https://dither.mslv.space/api/telegram';

try {
    if (!token) throw new Error();
    const current = await telegram(token, 'getWebhookInfo');
    if (current.url && current.url !== url) {
        console.error('This bot already has a different webhook. Use a dedicated bot.');
        process.exitCode = 1;
    } else {
        await telegram(token, 'setWebhook', {
            url, secret_token: hookSecret(token), allowed_updates: ['message', 'callback_query'],
            max_connections: 2, drop_pending_updates: false,
        });
        const status = await telegram(token, 'getWebhookInfo');
        if (status.url !== url || !status.allowed_updates?.includes('callback_query')) throw new Error();
        console.log('Telegram webhook connected:', url);
        for (const language_code of ['', 'ru']) {
            const { commands, description } = botProfile(language_code === 'ru');
            await telegram(token, 'setMyCommands', { language_code, commands });
            await telegram(token, 'setMyDescription', { language_code, description });
            console.log('Telegram menu configured:', language_code || 'default');
        }
    }
} catch {
    console.error('Check the bot configuration and Telegram connection.');
    process.exitCode = 1;
}
