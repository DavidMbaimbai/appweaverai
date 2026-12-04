import { z } from 'zod';

import { ingestInbound } from '@/lib/messaging/ingest';
import { prisma } from '@/lib/prisma';
import { suppress } from '@/lib/outreach/process';

import { isEmail, normalizeEmail } from './logic';
import { logActivity } from './service';
import { classifyReplyIntent, deterministicReplyDraft } from './reply-intelligence';

export const inboundLeadEmailSchema = z.object({
  projectId: z.string().trim().min(1).max(100),
  providerMessageId: z.string().trim().min(1).max(300),
  fromEmail: z.string().trim().max(254).refine(isEmail, 'Invalid sender email'),
  fromName: z.string().trim().max(200).optional(),
  subject: z.string().trim().max(500).optional(),
  body: z.string().max(8000),
  receivedAt: z.string().datetime({ offset: true }).optional(),
});

export type InboundLeadEmail = z.infer<typeof inboundLeadEmailSchema>;

export type LeadEmailIngestResult =
  | { ok: false; error: 'invalid-sender' | 'lead-not-found' }
  | { ok: true; duplicate: boolean; conversationId: string; messageId?: string; leadId: string; optedOut: boolean };

/** Unsubscribe is intentionally narrow: ordinary conversational words do not opt a lead out. */
export function isEmailUnsubscribe(body: string) {
  return /\b(?:unsubscribe|opt[\s-]?out|remove me|stop (?:emailing|contacting)|do not email|don't email)\b/i.test(body);
}

/**
 * Ingests a normalized provider event into the project's lead-linked inbox.
 * The caller must authenticate the provider before invoking this service.
 */
export async function ingestLeadEmailReply(input: InboundLeadEmail): Promise<LeadEmailIngestResult> {
  const email = normalizeEmail(input.fromEmail);
  if (!email || !isEmail(email)) return { ok: false, error: 'invalid-sender' };

  const lead = await prisma.lead.findFirst({
    where: { projectId: input.projectId, email },
    select: { id: true, optedOut: true },
  });
  if (!lead) return { ok: false, error: 'lead-not-found' };

  const message = {
    channel: 'EMAIL' as const,
    providerMessageId: input.providerMessageId,
    externalThreadId: email,
    contactRef: email,
    contactName: input.fromName,
    body: [input.subject ? `Subject: ${input.subject}` : '', input.body.trim()].filter(Boolean).join('\n\n').slice(0, 8000),
    receivedAt: input.receivedAt ? new Date(input.receivedAt) : undefined,
    leadId: lead.id,
  };
  const ingested = await ingestInbound({ type: 'PROJECT', projectId: input.projectId }, message);
  const conversationId = ingested.duplicate
    ? (
        await prisma.conversation.findFirst({
          where: { scopeType: 'PROJECT', scopeId: input.projectId, channel: 'EMAIL', externalThreadId: email },
          select: { id: true },
        })
      )?.id
    : ingested.conversationId;
  if (!conversationId) return { ok: false, error: 'lead-not-found' };

  const optedOut = isEmailUnsubscribe(input.body) || (input.subject ? isEmailUnsubscribe(input.subject) : false);
  const intent = classifyReplyIntent(input.subject, input.body);
  if (!ingested.duplicate) {
    await prisma.inboxMessage.updateMany({
      where: { id: ingested.messageId },
      data: { category: intent, isDraft: false },
    });
  }
  if (optedOut) {
    const changed = await prisma.lead.updateMany({
      where: { id: lead.id, optedOut: false },
      data: { optedOut: true },
    });
    await suppress(email, 'Lead email reply requested unsubscribe');
    if (changed.count) await logActivity(lead.id, 'OPT_OUT', 'Marked do-not-contact from an inbound email unsubscribe');
  } else if (!ingested.duplicate && intent !== 'out_of_office') {
    const draft = deterministicReplyDraft(intent, input.fromName);
    await prisma.inboxMessage.create({
      data: {
        conversationId,
        channel: 'EMAIL',
        direction: 'OUTBOUND',
        body: draft.body,
        category: intent,
        isDraft: true,
        aiGenerated: false,
      },
    });
  }

  return {
    ok: true,
    duplicate: ingested.duplicate,
    conversationId,
    messageId: ingested.duplicate ? undefined : ingested.messageId,
    leadId: lead.id,
    optedOut,
  };
}
