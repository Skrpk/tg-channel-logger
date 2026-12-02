import { formatMessage } from './format.js';
import type {
  ChannelLogger,
  ChatId,
  LogEvent,
  LogLevel,
  TelegramLogger,
  TelegramLoggerOptions,
} from './types.js';

export class TelegramLoggerError extends Error {
  constructor(
    message: string,
    /** HTTP status from the Bot API, if a response was received. */
    readonly status?: number,
    /** Telegram's `description` field, if present. */
    readonly description?: string,
  ) {
    super(message);
    this.name = 'TelegramLoggerError';
  }
}

interface TelegramResponse {
  ok: boolean;
  description?: string;
  parameters?: { retry_after?: number };
}

const MAX_RETRY_AFTER_S = 30;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Create a logger that posts info / warning / error events to named Telegram channels.
 *
 * @example
 * const logger = createTelegramLogger({
 *   botToken: process.env.TG_BOT_TOKEN!,
 *   channels: { sales: '-1001234567890', onboarding: '-1009876543210' },
 * });
 * await logger.info('sales', 'Invoice email sent', { to: 'a@b.com' });
 */
export function createTelegramLogger<const C extends string>(
  options: TelegramLoggerOptions<C>,
): TelegramLogger<C> {
  const {
    botToken,
    channels,
    appName,
    timestamp = true,
    silent = false,
    enabled = true,
    throwOnError = false,
    onError,
    timeoutMs = 10_000,
    retries = 2,
    apiBaseUrl = 'https://api.telegram.org',
  } = options;

  if (enabled) {
    if (!botToken) throw new TelegramLoggerError('createTelegramLogger: `botToken` is required');
    if (!channels || Object.keys(channels).length === 0) {
      throw new TelegramLoggerError('createTelegramLogger: at least one channel is required');
    }
  }

  const fetchImpl = options.fetch ?? globalThis.fetch;
  const url = `${apiBaseUrl.replace(/\/+$/, '')}/bot${botToken}/sendMessage`;

  const isSilent = (level: LogLevel) =>
    typeof silent === 'boolean' ? silent : (silent[level] ?? false);

  async function send(chatId: ChatId, text: string, level: LogLevel): Promise<void> {
    const body = JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_notification: isSilent(level),
      link_preview_options: { is_disabled: true },
    });

    for (let attempt = 0; ; attempt++) {
      const outcome = await attemptSend(body, attempt);
      if (outcome === true) return;
      if (outcome.retryInMs === undefined || attempt >= retries) throw outcome.error;
      await sleep(outcome.retryInMs);
    }
  }

  async function attemptSend(
    body: string,
    attempt: number,
  ): Promise<true | { error: TelegramLoggerError; retryInMs?: number }> {
    const backoffMs = 500 * 2 ** attempt;
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      return { error: new TelegramLoggerError(`Failed to reach Telegram: ${reason}`), retryInMs: backoffMs };
    }

    const json = (await res.json().catch(() => null)) as TelegramResponse | null;
    if (res.ok && json?.ok) return true;

    const error = new TelegramLoggerError(
      `Telegram API error ${res.status}: ${json?.description ?? res.statusText}`,
      res.status,
      json?.description,
    );
    if (res.status === 429) {
      const retryAfterS = Math.min(json?.parameters?.retry_after ?? 1, MAX_RETRY_AFTER_S);
      return { error, retryInMs: retryAfterS * 1000 };
    }
    if (res.status >= 500) return { error, retryInMs: backoffMs };
    return { error }; // 4xx (bad chat id, bot not admin, …) won't fix itself
  }

  async function log(level: LogLevel, channel: C, message: string, data?: unknown): Promise<boolean> {
    if (!enabled) return false;
    const event: LogEvent<C> = { level, channel, message, data };
    try {
      if (!Object.prototype.hasOwnProperty.call(channels, channel)) {
        throw new TelegramLoggerError(
          `Unknown channel "${String(channel)}". Configured: ${Object.keys(channels).join(', ')}`,
        );
      }
      const text = formatMessage({
        level,
        channel,
        message: String(message),
        data,
        appName,
        date: timestamp ? new Date() : undefined,
      });
      await send(channels[channel], text, level);
      return true;
    } catch (err) {
      if (throwOnError) throw err;
      try {
        onError?.(err, event);
      } catch {
        // never let a faulty onError crash the caller
      }
      return false;
    }
  }

  const bound = (channel: C): ChannelLogger => ({
    info: (message, data) => log('info', channel, message, data),
    warning: (message, data) => log('warning', channel, message, data),
    error: (message, data) => log('error', channel, message, data),
  });

  return {
    log,
    info: (channel, message, data) => log('info', channel, message, data),
    warning: (channel, message, data) => log('warning', channel, message, data),
    error: (channel, message, data) => log('error', channel, message, data),
    channel: bound,
  };
}
