export type LogLevel = 'info' | 'warning' | 'error';

/** A Telegram chat id (e.g. `-1001234567890`) or public channel username (e.g. `@my_channel`). */
export type ChatId = string | number;

export interface LogEvent<C extends string = string> {
  level: LogLevel;
  channel: C;
  message: string;
  data?: unknown;
}

export interface TelegramLoggerOptions<C extends string> {
  /** Bot token from @BotFather. The bot must be an admin of every channel it posts to. */
  botToken: string;
  /** Named channels: `{ sales: '-100123…', onboarding: '-100456…' }`. */
  channels: Record<C, ChatId>;
  /** Shown in the footer of every message, e.g. `"email-service"`. */
  appName?: string;
  /** Add an ISO timestamp to the footer. Default: `true`. */
  timestamp?: boolean;
  /**
   * Send messages without a notification sound.
   * Pass a boolean for all levels or per-level, e.g. `{ info: true }`. Default: `false`.
   */
  silent?: boolean | Partial<Record<LogLevel, boolean>>;
  /** Turn sending off entirely (e.g. in tests/local dev). Default: `true`. */
  enabled?: boolean;
  /** Reject the returned promise when sending fails instead of resolving `false`. Default: `false`. */
  throwOnError?: boolean;
  /** Called when a message could not be delivered (only when `throwOnError` is false). */
  onError?: (error: unknown, event: LogEvent<C>) => void;
  /** Per-request timeout in ms. Default: `10000`. */
  timeoutMs?: number;
  /** How many times to retry after a Telegram 429 / network error. Default: `2`. */
  retries?: number;
  /** Custom fetch implementation. Default: global `fetch` (Node 18+). */
  fetch?: typeof fetch;
  /** Override the Bot API base URL (for a local Bot API server). Default: `https://api.telegram.org`. */
  apiBaseUrl?: string;
}

export interface ChannelLogger {
  info(message: string, data?: unknown): Promise<boolean>;
  warning(message: string, data?: unknown): Promise<boolean>;
  error(message: string, data?: unknown): Promise<boolean>;
}

export interface TelegramLogger<C extends string> {
  info(channel: C, message: string, data?: unknown): Promise<boolean>;
  warning(channel: C, message: string, data?: unknown): Promise<boolean>;
  error(channel: C, message: string, data?: unknown): Promise<boolean>;
  log(level: LogLevel, channel: C, message: string, data?: unknown): Promise<boolean>;
  /** A logger bound to one channel: `logger.channel('sales').info('…')`. */
  channel(channel: C): ChannelLogger;
}
