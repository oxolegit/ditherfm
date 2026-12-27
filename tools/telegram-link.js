import { randomBytes } from 'node:crypto';
import { sign, telegram } from '../lib/telegram.js';

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
    console.error('Set TELEGRAM_BOT_TOKEN in .env.local.');
    process.exitCode = 1;
} else {
    try {
        const hook = await telegram(token, 'getWebhookInfo');
        if (hook.url) {
            console.error('This bot already has a webhook. Use a separate bot for ditherfm.');
            process.exitCode = 1;
        } else {
            const ticket = sign(token, 'link', randomBytes(24).toString('base64url'), 600);
            console.log('Open this private link in your player within 10 minutes. Do not share it.');
            console.log('https://dither.mslv.space/#telegram=' + ticket);
        }
    } catch {
        console.error('Check the bot token and Telegram connection.');
        process.exitCode = 1;
    }
}
