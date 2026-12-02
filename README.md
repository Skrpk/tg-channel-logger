# tg-channel-logger

Tiny, zero-dependency TypeScript logger that posts **info / warning / error** events to **named Telegram channels** — with a custom message and an optional JSON payload. Built for backend notifications like "email sent", "email bounced", "SMTP down".

- Configure once, log anywhere
- Named channels with type-safe autocomplete (`'sales' | 'onboarding'`)
- Attach any JSON object (Errors, BigInts, Maps, Sets and circular refs are handled)
- Never throws by default — logging can't break your email flow
- Retries on Telegram rate limits (429) and network/5xx errors
- Messages are auto-truncated to Telegram's 4096-char limit
- ESM + CommonJS, Node 18+, no runtime dependencies

## Install

```bash
npm install tg-channel-logger
```

## Setup

1. Create a bot with [@BotFather](https://t.me/BotFather) and copy its token.
2. Add the bot to each channel as an **admin** with permission to post messages.
3. Get each channel's id (looks like `-1001234567890`). Easiest: forward a message from the channel to [@userinfobot](https://t.me/userinfobot), or post in the channel and open `https://api.telegram.org/bot<TOKEN>/getUpdates`. Public channels can also use `'@channel_username'`.

## Usage

```ts
import { createTelegramLogger } from 'tg-channel-logger';

export const tgLogger = createTelegramLogger({
  botToken: process.env.TG_BOT_TOKEN!,
  channels: {
    sales: '-1001234567890',
    onboarding: '-1009876543210',
  },
  appName: 'email-service', // optional, shown in the footer
});

await tgLogger.info('onboarding', 'Welcome email sent', { userId: 42, to: 'jane@acme.com' });
await tgLogger.warning('sales', 'Email delayed: provider is slow', { latencyMs: 8200 });
await tgLogger.error('sales', 'Invoice email bounced', { invoiceId: 'INV-981', error });
```

Or bind a channel once:

```ts
const sales = tgLogger.channel('sales');
await sales.info('Quote sent', { dealId: 'D-17' });
```

Channel names are type-checked: `tgLogger.info('billing', …)` is a compile error if `billing` isn't configured.

What lands in the channel:

> ℹ️ **INFO** · #onboarding
> **Welcome email sent**
> ```json
> {
>   "userId": 42,
>   "to": "jane@acme.com"
> }
> ```
> _email-service · 2026-12-02T19:40:00.000Z_

The `#channel` hashtag lets you search a shared chat by channel name.

### Fire-and-forget

Every call returns `Promise<boolean>` (`true` = delivered) and never rejects unless you set `throwOnError`. You can `await` it or not:

```ts
void tgLogger.info('sales', 'Email queued'); // don't slow down the request
```

## Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `botToken` | `string` | — | Bot token from @BotFather. |
| `channels` | `Record<string, string \| number>` | — | Channel name → chat id (or `@username`). |
| `appName` | `string` | — | Shown in each message's footer. |
| `timestamp` | `boolean` | `true` | Add an ISO timestamp to the footer. |
| `silent` | `boolean \| { info?, warning?, error? }` | `false` | Send without notification sound, globally or per level (e.g. `{ info: true }`). |
| `enabled` | `boolean` | `true` | Set `false` to make every call a no-op (local dev, tests). |
| `throwOnError` | `boolean` | `false` | Reject the promise on failure instead of resolving `false`. |
| `onError` | `(error, event) => void` | — | Called when a message couldn't be delivered. |
| `timeoutMs` | `number` | `10000` | Per-request timeout. |
| `retries` | `number` | `2` | Retries after 429 / 5xx / network errors (honours Telegram's `retry_after`). |
| `fetch` | `typeof fetch` | global `fetch` | Custom fetch implementation. |
| `apiBaseUrl` | `string` | `https://api.telegram.org` | For a self-hosted Bot API server. |

Example: report failures to your main logger and disable in tests:

```ts
createTelegramLogger({
  botToken: process.env.TG_BOT_TOKEN ?? '',
  channels: { sales: process.env.TG_SALES_CHANNEL! },
  enabled: process.env.NODE_ENV === 'production',
  onError: (err, event) => console.error('Telegram log failed', event.channel, err),
});
```

## API

- `createTelegramLogger(options)` → logger
- `logger.info(channel, message, data?)`
- `logger.warning(channel, message, data?)`
- `logger.error(channel, message, data?)`
- `logger.log(level, channel, message, data?)`
- `logger.channel(channel)` → `{ info, warning, error }` bound to that channel
- `TelegramLoggerError` — has `status` and `description` from the Bot API when available
- `formatMessage(...)` — the HTML formatter, exported if you want to preview output

## License

MIT
