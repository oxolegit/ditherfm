import { createInbox } from '../lib/inbox.js';
import { handle } from '../lib/telegram-api.js';

export function POST(request) {
    return handle(request, process.env.TELEGRAM_BOT_TOKEN, createInbox());
}
