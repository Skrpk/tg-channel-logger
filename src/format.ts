import type { LogLevel } from './types.js';

/** Telegram's hard limit for a single message's text. */
export const TELEGRAM_MAX_LENGTH = 4096;

const LEVEL_EMOJI: Record<LogLevel, string> = {
  info: 'ℹ️',
  warning: '⚠️',
  error: '🚨',
};

const TRUNCATED = '… (truncated)';

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** JSON.stringify that survives Errors, BigInts and circular references. */
export function safeStringify(value: unknown): string {
  // Chain of objects from the root down to the current node: { original, what we emitted }.
  const ancestors: Array<{ orig: object; out: unknown }> = [];
  try {
    const out = JSON.stringify(
      value,
      function (this: unknown, _key, val: unknown) {
        if (typeof val === 'bigint') return val.toString();
        if (val === null || typeof val !== 'object') return val;
        while (ancestors.length > 0 && ancestors[ancestors.length - 1]!.out !== this) {
          ancestors.pop();
        }
        if (ancestors.some((a) => a.orig === val)) return '[Circular]';
        let result: unknown = val;
        if (val instanceof Error) {
          result = { ...val, name: val.name, message: val.message, stack: val.stack };
        } else if (val instanceof Map) {
          result = Object.fromEntries(val);
        } else if (val instanceof Set) {
          result = [...val];
        }
        ancestors.push({ orig: val, out: result });
        return result;
      },
      2,
    );
    return out ?? String(value);
  } catch (err) {
    return `[Unserializable: ${err instanceof Error ? err.message : String(err)}]`;
  }
}

/** Cut `raw` so that its escaped form fits in `budget` characters. */
function fitEscaped(raw: string, budget: number): string {
  let escaped = escapeHtml(raw);
  if (escaped.length <= budget) return escaped;
  let slice = raw.slice(0, Math.max(0, budget - TRUNCATED.length));
  escaped = escapeHtml(slice);
  while (escaped.length + TRUNCATED.length > budget && slice.length > 0) {
    slice = slice.slice(0, slice.length - (escaped.length + TRUNCATED.length - budget));
    escaped = escapeHtml(slice);
  }
  return escaped + TRUNCATED;
}

export interface FormatInput {
  level: LogLevel;
  channel: string;
  message: string;
  data?: unknown;
  appName?: string;
  date?: Date;
}

/** Build the HTML (parse_mode=HTML) text sent to Telegram. */
export function formatMessage(input: FormatInput): string {
  const { level, channel, message, data, appName, date } = input;

  const header = `${LEVEL_EMOJI[level]} <b>${level.toUpperCase()}</b> · #${escapeHtml(
    channel.replace(/[^\p{L}\p{N}_]/gu, '_'),
  )}`;

  const footerParts = [appName, date?.toISOString()].filter(Boolean) as string[];
  const footer = footerParts.length ? `<i>${escapeHtml(footerParts.join(' · '))}</i>` : '';

  const hasData = data !== undefined;
  const preOpen = '<pre><code class="language-json">';
  const preClose = '</code></pre>';

  const fixed =
    header.length +
    1 + // newline after header
    (footer ? footer.length + 2 : 0) +
    (hasData ? preOpen.length + preClose.length + 2 : 0) +
    7; // <b></b> around message

  let budget = TELEGRAM_MAX_LENGTH - fixed;

  // The message gets priority, but never more than ~half the space when there is data too.
  const messageBudget = hasData ? Math.max(Math.floor(budget / 2), 200) : budget;
  const body = fitEscaped(message, messageBudget);
  budget -= body.length;

  let text = `${header}\n<b>${body}</b>`;
  if (hasData) text += `\n\n${preOpen}${fitEscaped(safeStringify(data), budget)}${preClose}`;
  if (footer) text += `\n\n${footer}`;
  return text;
}
