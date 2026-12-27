import { hookSecret, telegram } from '../lib/telegram.js';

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
            url, secret_token: hookSecret(token), allowed_updates: ['message'],
            max_connections: 2, drop_pending_updates: false,
        });
        const status = await telegram(token, 'getWebhookInfo');
        if (status.url !== url) throw new Error();
        console.log('Telegram webhook connected:', url);
    }
} catch {
    console.error('Check the bot configuration and Telegram connection.');
    process.exitCode = 1;
}
