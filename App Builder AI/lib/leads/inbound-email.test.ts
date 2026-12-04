import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  lead: { findFirst: vi.fn(), updateMany: vi.fn() },
  conversation: { findFirst: vi.fn() },
  inboxMessage: { updateMany: vi.fn(), create: vi.fn() },
}));
const ingest = vi.hoisted(() => vi.fn());
const suppress = vi.hoisted(() => vi.fn());
const logActivity = vi.hoisted(() => vi.fn());

vi.mock('@/lib/prisma', () => ({ prisma: db }));
vi.mock('@/lib/messaging/ingest', () => ({ ingestInbound: ingest }));
vi.mock('@/lib/outreach/process', () => ({ suppress }));
vi.mock('./service', () => ({ logActivity }));

import { ingestLeadEmailReply, isEmailUnsubscribe } from './inbound-email';

beforeEach(() => {
  vi.clearAllMocks();
  db.lead.findFirst.mockResolvedValue({ id: 'lead-1', optedOut: false });
  db.lead.updateMany.mockResolvedValue({ count: 1 });
  ingest.mockResolvedValue({ duplicate: false, conversationId: 'conversation-1', messageId: 'message-1', humanTakeover: false });
  db.conversation.findFirst.mockResolvedValue({ id: 'conversation-1' });
  db.inboxMessage.updateMany.mockResolvedValue({ count: 1 });
  db.inboxMessage.create.mockResolvedValue({ id: 'draft-1' });
  suppress.mockResolvedValue(undefined);
});

describe('inbound lead email', () => {
  it('links a normalized sender to the project lead and stores the inbound message idempotently', async () => {
    const result = await ingestLeadEmailReply({
      projectId: 'project-1',
      providerMessageId: 'provider-1',
      fromEmail: ' Lead@Example.COM ',
      fromName: 'Ann',
      subject: 'Re: Hello',
      body: 'Thanks',
    });

    expect(result).toMatchObject({ ok: true, conversationId: 'conversation-1', messageId: 'message-1', leadId: 'lead-1', optedOut: false });
    expect(db.lead.findFirst).toHaveBeenCalledWith({ where: { projectId: 'project-1', email: 'lead@example.com' }, select: { id: true, optedOut: true } });
    expect(ingest).toHaveBeenCalledWith(
      { type: 'PROJECT', projectId: 'project-1' },
      expect.objectContaining({ externalThreadId: 'lead@example.com', contactRef: 'lead@example.com', leadId: 'lead-1' }),
    );
    expect(suppress).not.toHaveBeenCalled();
  });

  it('marks a lead opted out and suppresses the address for an unsubscribe reply', async () => {
    const result = await ingestLeadEmailReply({
      projectId: 'project-1',
      providerMessageId: 'provider-2',
      fromEmail: 'lead@example.com',
      body: 'Please unsubscribe me.',
    });

    expect(result).toMatchObject({ ok: true, optedOut: true });
    expect(db.lead.updateMany).toHaveBeenCalledWith({ where: { id: 'lead-1', optedOut: false }, data: { optedOut: true } });
    expect(suppress).toHaveBeenCalledWith('lead@example.com', 'Lead email reply requested unsubscribe');
    expect(logActivity).toHaveBeenCalledWith('lead-1', 'OPT_OUT', expect.stringContaining('inbound email'));
  });

  it('returns the existing conversation when the provider retries the same message', async () => {
    ingest.mockResolvedValue({ duplicate: true });
    const result = await ingestLeadEmailReply({
      projectId: 'project-1',
      providerMessageId: 'provider-1',
      fromEmail: 'lead@example.com',
      body: 'Hello again',
    });
    expect(result).toMatchObject({ ok: true, duplicate: true, conversationId: 'conversation-1', leadId: 'lead-1' });
  });

  it('does not create an unlinked conversation for another tenant or unknown lead', async () => {
    db.lead.findFirst.mockResolvedValue(null);
    const result = await ingestLeadEmailReply({
      projectId: 'other-project',
      providerMessageId: 'provider-3',
      fromEmail: 'lead@example.com',
      body: 'Hello',
    });
    expect(result).toEqual({ ok: false, error: 'lead-not-found' });
    expect(ingest).not.toHaveBeenCalled();
  });

  it('recognizes unsubscribe language without treating ordinary replies as opt-out', () => {
    expect(isEmailUnsubscribe('Please remove me from future emails')).toBe(true);
    expect(isEmailUnsubscribe('Thanks, looking forward to the call')).toBe(false);
  });
});
