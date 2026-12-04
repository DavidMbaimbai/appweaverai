import { createHmac, timingSafeEqual } from 'node:crypto';
import type { InboundMessage, StatusUpdate } from './types';

export type MailboxProvider = 'gmail' | 'microsoft-graph' | 'imap';
export type NormalizedMailboxEvent =
  | { kind: 'inbound'; eventId: string; message: InboundMessage }
  | { kind: 'status'; eventId: string; update: StatusUpdate; email?: string; projectId: string };

export type MailboxAdapter = {
  provider: MailboxProvider;
  normalize(payload: unknown, projectId: string): NormalizedMailboxEvent[];
  validateWebhook(input: { headers: Headers; body: string; payload: unknown }): { ok: true } | { ok: false; error: string };
  poll(): Promise<NormalizedMailboxEvent[]>;
};

function required(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} is required for this mailbox adapter.`);
  return value.trim();
}

function emailEvent(raw: Record<string, unknown>, projectId: string, provider: MailboxProvider): NormalizedMailboxEvent {
  const from = raw.from as Record<string, unknown> | undefined;
  const email = required(from?.email ?? raw.fromEmail, 'from email').toLowerCase();
  const id = required(raw.id ?? raw.messageId, 'provider message id');
  return {
    kind: 'inbound',
    eventId: `${provider}:${id}`,
    message: {
      channel: 'EMAIL',
      providerMessageId: id,
      externalThreadId: String(raw.threadId ?? email),
      contactRef: email,
      contactName: typeof from?.name === 'string' ? from.name : typeof raw.fromName === 'string' ? raw.fromName : undefined,
      body: String(raw.body ?? raw.text ?? '').slice(0, 8000),
      receivedAt: raw.receivedAt ? new Date(String(raw.receivedAt)) : undefined,
      leadId: typeof raw.leadId === 'string' ? raw.leadId : undefined,
      accountId: projectId,
    },
  };
}

function normalizeEvent(payload: unknown, projectId: string, provider: MailboxProvider): NormalizedMailboxEvent[] {
  const rows = Array.isArray(payload) ? payload : Array.isArray((payload as { notifications?: unknown[] })?.notifications) ? (payload as { notifications: unknown[] }).notifications : [payload];
  return rows.map((item) => {
    const raw = item as Record<string, unknown>;
    const kind = String(raw.eventType ?? raw.type ?? '').toLowerCase();
    if (kind.includes('bounce') || kind.includes('complaint')) {
      const id = required(raw.id ?? raw.messageId, 'provider message id');
      const email = String(raw.email ?? (raw.recipient as Record<string, unknown> | undefined)?.email ?? '').toLowerCase();
      return { kind: 'status', eventId: `${provider}:${id}:${kind}`, projectId, email, update: { channel: 'EMAIL', providerMessageId: id, status: 'FAILED', eventId: `${provider}:${id}:${kind}`, error: kind } };
    }
    return emailEvent(raw, projectId, provider);
  });
}

export const mailboxAdapters: Record<MailboxProvider, MailboxAdapter> = {
  gmail: {
    provider: 'gmail',
    normalize: (payload, projectId) => normalizeEvent(payload, projectId, 'gmail'),
    validateWebhook: ({ headers, body }) => verifyHmac(headers.get('x-gmail-signature'), body, process.env.GMAIL_WEBHOOK_SECRET, 'Gmail'),
    poll: async () => { throw new Error('Gmail polling requires a project OAuth connection and is not enabled for this webhook route.'); },
  },
  'microsoft-graph': {
    provider: 'microsoft-graph',
    normalize: (payload, projectId) => normalizeEvent(payload, projectId, 'microsoft-graph'),
    validateWebhook: ({ payload }) => {
      const state = (payload as { clientState?: unknown })?.clientState;
      return state && process.env.MICROSOFT_GRAPH_CLIENT_STATE && state === process.env.MICROSOFT_GRAPH_CLIENT_STATE
        ? { ok: true }
        : { ok: false, error: 'Microsoft Graph clientState validation failed.' };
    },
    poll: async () => { throw new Error('Microsoft Graph polling requires a project OAuth connection and is not enabled for this webhook route.'); },
  },
  imap: {
    provider: 'imap',
    normalize: (payload, projectId) => normalizeEvent(payload, projectId, 'imap'),
    validateWebhook: () => ({ ok: false, error: 'IMAP has no webhook protocol; use the authenticated polling worker.' }),
    poll: async () => { throw new Error('IMAP polling requires encrypted project mailbox credentials and a worker configuration.'); },
  },
};

function verifyHmac(given: string | null, body: string, secret: string | undefined, provider: string) {
  if (!secret) return { ok: false as const, error: `${provider} webhook secret is not configured.` };
  if (!given) return { ok: false as const, error: `${provider} webhook signature is missing.` };
  const expected = createHmac('sha256', secret).update(body).digest('hex');
  const left = Buffer.from(given.replace(/^sha256=/, ''), 'hex');
  const right = Buffer.from(expected, 'hex');
  return left.length === right.length && timingSafeEqual(left, right) ? { ok: true as const } : { ok: false as const, error: `${provider} webhook signature is invalid.` };
}

export function getMailboxAdapter(provider: string) {
  if (!(provider in mailboxAdapters)) throw new Error(`Unsupported mailbox provider: ${provider}.`);
  return mailboxAdapters[provider as MailboxProvider];
}
