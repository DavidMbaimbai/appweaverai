import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

import { getMailboxAdapter } from './mailbox-adapters';

describe('mailbox adapters', () => {
  it('requires configured Gmail signatures and normalizes duplicate-safe events', () => {
    vi.stubEnv('GMAIL_WEBHOOK_SECRET', 'secret');
    const body = JSON.stringify({ id: 'm1', fromEmail: 'person@example.com', body: 'hello' });
    const request = new Headers({ 'x-gmail-signature': createHmac('sha256', 'secret').update(body).digest('hex') });
    const adapter = getMailboxAdapter('gmail');
    expect(adapter.validateWebhook({ headers: request, body, payload: JSON.parse(body) })).toEqual({ ok: true });
    expect(adapter.normalize(JSON.parse(body), 'project-1')[0]).toMatchObject({ eventId: 'gmail:m1', kind: 'inbound' });
  });

  it('does not pretend IMAP supports webhooks or polling without credentials', async () => {
    const adapter = getMailboxAdapter('imap');
    expect(adapter.validateWebhook({ headers: new Headers(), body: '{}', payload: {} }).ok).toBe(false);
    await expect(adapter.poll()).rejects.toThrow('encrypted project mailbox credentials');
  });
});
