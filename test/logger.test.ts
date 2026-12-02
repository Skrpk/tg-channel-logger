import { describe, expect, it, vi } from 'vitest';
import { createTelegramLogger, formatMessage, TelegramLoggerError } from '../src/index.js';
import { safeStringify, TELEGRAM_MAX_LENGTH } from '../src/format.js';

type Call = { url: string; body: Record<string, unknown> };

function mockFetch(responses: Array<{ status: number; json: unknown } | Error> = []) {
  const calls: Call[] = [];
  let i = 0;
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    const r = responses[Math.min(i++, responses.length - 1)] ?? { status: 200, json: { ok: true } };
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.json), { status: r.status });
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

const channels = { sales: '-1001', onboarding: -1002 } as const;

describe('createTelegramLogger', () => {
  it('sends to the right channel with HTML formatting', async () => {
    const { fetch, calls } = mockFetch();
    const logger = createTelegramLogger({ botToken: 'T', channels, fetch, appName: 'mailer' });

    const ok = await logger.info('sales', 'Invoice <sent>', { to: 'a@b.com' });

    expect(ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.telegram.org/botT/sendMessage');
    const body = calls[0]!.body;
    expect(body.chat_id).toBe('-1001');
    expect(body.parse_mode).toBe('HTML');
    expect(body.text).toContain('ℹ️ <b>INFO</b> · #sales');
    expect(body.text).toContain('<b>Invoice &lt;sent&gt;</b>');
    expect(body.text).toContain('<pre><code class="language-json">{\n  "to": "a@b.com"\n}</code></pre>');
    expect(body.text).toContain('<i>mailer · ');
  });

  it('supports warning, error and bound channel loggers', async () => {
    const { fetch, calls } = mockFetch();
    const logger = createTelegramLogger({ botToken: 'T', channels, fetch, timestamp: false });

    await logger.warning('onboarding', 'slow');
    await logger.channel('onboarding').error('bounced');

    expect(calls[0]!.body.chat_id).toBe(-1002);
    expect(calls[0]!.body.text).toBe('⚠️ <b>WARNING</b> · #onboarding\n<b>slow</b>');
    expect(calls[1]!.body.text).toContain('🚨 <b>ERROR</b>');
  });

  it('applies per-level silent setting', async () => {
    const { fetch, calls } = mockFetch();
    const logger = createTelegramLogger({ botToken: 'T', channels, fetch, silent: { info: true } });
    await logger.info('sales', 'a');
    await logger.error('sales', 'b');
    expect(calls[0]!.body.disable_notification).toBe(true);
    expect(calls[1]!.body.disable_notification).toBe(false);
  });

  it('does not throw by default and reports via onError', async () => {
    const { fetch } = mockFetch([{ status: 400, json: { ok: false, description: 'chat not found' } }]);
    const onError = vi.fn();
    const logger = createTelegramLogger({ botToken: 'T', channels, fetch, onError });

    expect(await logger.error('sales', 'x')).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
    const [err, event] = onError.mock.calls[0]!;
    expect(err).toBeInstanceOf(TelegramLoggerError);
    expect(err.status).toBe(400);
    expect(err.description).toBe('chat not found');
    expect(event).toMatchObject({ level: 'error', channel: 'sales', message: 'x' });
  });

  it('throws when throwOnError is set', async () => {
    const { fetch } = mockFetch([{ status: 403, json: { ok: false, description: 'forbidden' } }]);
    const logger = createTelegramLogger({ botToken: 'T', channels, fetch, throwOnError: true });
    await expect(logger.info('sales', 'x')).rejects.toThrow('Telegram API error 403: forbidden');
  });

  it('rejects unknown channels at runtime', async () => {
    const { fetch, calls } = mockFetch();
    const logger = createTelegramLogger({ botToken: 'T', channels, fetch, throwOnError: true });
    // @ts-expect-error — 'billing' is not a configured channel
    await expect(logger.info('billing', 'x')).rejects.toThrow('Unknown channel "billing"');
    expect(calls).toHaveLength(0);
  });

  it('retries on 429 using retry_after and on network errors', async () => {
    vi.useFakeTimers();
    try {
      const { fetch, calls } = mockFetch([
        { status: 429, json: { ok: false, parameters: { retry_after: 2 } } },
        new TypeError('fetch failed'),
        { status: 200, json: { ok: true } },
      ]);
      const logger = createTelegramLogger({ botToken: 'T', channels, fetch });
      const p = logger.info('sales', 'x');
      await vi.runAllTimersAsync();
      expect(await p).toBe(true);
      expect(calls).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up after `retries` attempts', async () => {
    vi.useFakeTimers();
    try {
      const { fetch, calls } = mockFetch([{ status: 502, json: { ok: false, description: 'Bad Gateway' } }]);
      const onError = vi.fn();
      const logger = createTelegramLogger({ botToken: 'T', channels, fetch, retries: 1, onError });
      const p = logger.info('sales', 'x');
      await vi.runAllTimersAsync();
      expect(await p).toBe(false);
      expect(calls).toHaveLength(2);
      expect(onError.mock.calls[0]![0].status).toBe(502);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does nothing when disabled', async () => {
    const { fetch, calls } = mockFetch();
    const logger = createTelegramLogger({ botToken: '', channels, fetch, enabled: false });
    expect(await logger.info('sales', 'x')).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('validates config', () => {
    expect(() => createTelegramLogger({ botToken: '', channels })).toThrow('botToken');
    expect(() => createTelegramLogger({ botToken: 'T', channels: {} })).toThrow('channel');
  });
});

describe('formatMessage', () => {
  it('stays within the Telegram limit for huge payloads', () => {
    const text = formatMessage({
      level: 'error',
      channel: 'sales',
      message: '<'.repeat(10_000),
      data: { html: '<&>'.repeat(10_000) },
      appName: 'mailer',
      date: new Date(0),
    });
    expect(text.length).toBeLessThanOrEqual(TELEGRAM_MAX_LENGTH);
    expect(text).toContain('… (truncated)');
    expect(text).toContain('</code></pre>');
    expect(text).toMatch(/1970-01-01T00:00:00.000Z<\/i>$/);
    expect(text).not.toMatch(/&[a-z]*…/); // never cuts an entity in half
  });

  it('sanitises channel names for hashtags', () => {
    const text = formatMessage({ level: 'info', channel: 'sales-eu', message: 'm' });
    expect(text).toContain('#sales_eu');
  });
});

describe('safeStringify', () => {
  it('handles errors, bigints, maps, sets and cycles', () => {
    const err = Object.assign(new Error('boom'), { code: 'E_SMTP' });
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    const shared = { x: 1 };
    const out = JSON.parse(
      safeStringify({ err, n: 10n, m: new Map([['k', 1]]), s: new Set([1]), cyclic, shared, again: shared }),
    );
    expect(out.err).toMatchObject({ name: 'Error', message: 'boom', code: 'E_SMTP' });
    expect(out.err.stack).toContain('boom');
    expect(out.n).toBe('10');
    expect(out.m).toEqual({ k: 1 });
    expect(out.s).toEqual([1]);
    expect(out.cyclic.self).toBe('[Circular]');
    expect(out.again).toEqual({ x: 1 }); // shared refs are not cycles
  });

  it('handles top-level primitives and undefined', () => {
    expect(safeStringify('hi')).toBe('"hi"');
    expect(safeStringify(undefined)).toBe('undefined');
  });
});
