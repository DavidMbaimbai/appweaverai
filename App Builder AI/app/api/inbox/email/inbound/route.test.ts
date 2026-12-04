import { beforeEach, describe, expect, it, vi } from 'vitest';

const ingest = vi.hoisted(() => vi.fn());
const schema = vi.hoisted(() => ({
  safeParse: vi.fn((value: unknown) => ({ success: true, data: value })),
}));

vi.mock('@/lib/leads/inbound-email', () => ({
  ingestLeadEmailReply: ingest,
  inboundLeadEmailSchema: schema,
}));

import { POST } from './route';

beforeEach(() => {
  vi.clearAllMocks();
  process.env.CRON_SECRET = 'test-secret';
  ingest.mockResolvedValue({
    ok: true,
    duplicate: false,
    conversationId: 'conversation-1',
    messageId: 'message-1',
    leadId: 'lead-1',
    optedOut: false,
  });
});

describe('normalized inbound lead email route', () => {
  it('requires the existing bearer authentication pattern', async () => {
    const response = await POST(new Request('https://app.example/api/inbox/email/inbound', { method: 'POST', body: '{}' }));
    expect(response.status).toBe(401);
    expect(ingest).not.toHaveBeenCalled();
  });

  it('accepts an authenticated normalized event and delegates to the service', async () => {
    const payload = { projectId: 'p1', providerMessageId: 'm1', fromEmail: 'lead@example.com', body: 'Hello' };
    const response = await POST(
      new Request('https://app.example/api/inbox/email/inbound', {
        method: 'POST',
        headers: { authorization: 'Bearer test-secret', 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ conversationId: 'conversation-1', messageId: 'message-1' });
    expect(ingest).toHaveBeenCalledWith(payload);
  });
});
