import { prisma } from '@/lib/prisma';
import { suppress } from '@/lib/outreach/process';
import { normalizeEmail } from './logic';

export type DeliverabilityEvent = 'bounce' | 'complaint' | 'delivered' | 'opened';

export function classifyDeliverabilityEvent(input: { type?: string; reason?: string; status?: string }): 'bounce' | 'complaint' | 'delivered' | 'unknown' {
  const value = `${input.type ?? ''} ${input.reason ?? ''} ${input.status ?? ''}`.toLowerCase();
  if (/\b(complaint|spam|abuse)\b/.test(value)) return 'complaint';
  if (/\b(bounce|undeliverable|rejected|hard[_ -]?fail|soft[_ -]?fail|hard[_ -]?bounce)\b/.test(value)) return 'bounce';
  if (/\b(delivered|success)\b/.test(value)) return 'delivered';
  return 'unknown';
}

export function withinSendWindow(now: Date, timeZone = 'UTC', startHour = 8, endHour = 18) {
  try {
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hour12: false }).format(now));
    return hour >= startHour && hour < endHour;
  } catch {
    throw new Error(`Invalid send-window timezone: ${timeZone}`);
  }
}

export async function recordDeliverabilityEvent(input: {
    projectId: string;
    email: string;
    eventId?: string;
    type?: string;
    reason?: string;
  }) {
    const email = normalizeEmail(input.email);
    if (!email) return { ok: false as const, error: 'Invalid email.' };
    const kind = classifyDeliverabilityEvent(input);
    if (kind === 'unknown') return { ok: false as const, error: 'Unsupported deliverability event.' };
    const lead = await prisma.lead.findFirst({ where: { projectId: input.projectId, email }, select: { id: true } });
    if (!lead) return { ok: false as const, error: 'Lead not found.' };
    if (input.eventId) {
      try {
        await prisma.leadDeliverabilityEvent.create({ data: { projectId: input.projectId, leadId: lead.id, externalEventId: input.eventId.slice(0, 200), kind, reason: input.reason?.slice(0, 300) } });
      } catch (error) {
        if ((error as { code?: string }).code === 'P2002') return { ok: true as const, kind, duplicate: true as const };
        throw error;
      }
    }
    if (kind === 'bounce' || kind === 'complaint') {
      const reason = `${kind}: ${(input.reason ?? 'provider event').slice(0, 300)}`;
      await prisma.lead.update({ where: { id: lead.id }, data: { optedOut: true } });
      await suppress(email, reason);
      await prisma.leadActivity.create({ data: { leadId: lead.id, type: kind.toUpperCase(), detail: reason } });
      await prisma.projectEmailDeliverability.upsert({
        where: { projectId: input.projectId },
        create: { projectId: input.projectId, lastBounceAt: kind === 'bounce' ? new Date() : null, lastComplaintAt: kind === 'complaint' ? new Date() : null, reputationScore: kind === 'complaint' ? 90 : 95 },
        update: {
          lastBounceAt: kind === 'bounce' ? new Date() : undefined,
          lastComplaintAt: kind === 'complaint' ? new Date() : undefined,
          reputationScore: { decrement: kind === 'complaint' ? 10 : 5 },
        },
      });
    }
    return { ok: true as const, kind };
}

export async function reserveSendSlot(projectId: string, dailyLimit: number, now = new Date()) {
    const state = await prisma.projectEmailDeliverability.upsert({
      where: { projectId },
      create: { projectId, dailyLimit, sentCount: 0, sentDate: now, warmupDay: 0, warmupDailyLimit: dailyLimit },
      update: {},
    });
    const sameDay = state.sentDate && state.sentDate.toISOString().slice(0, 10) === now.toISOString().slice(0, 10);
    const count = sameDay ? state.sentCount : 0;
    const effective = Math.min(state.dailyLimit || dailyLimit, state.warmupDailyLimit || dailyLimit);
    if (count >= effective) return { ok: false as const, error: 'Project email deliverability limit reached for today.' };
    const updated = await prisma.projectEmailDeliverability.updateMany({
      where: { projectId, ...(sameDay ? { sentCount: count } : { sentDate: state.sentDate }) },
      data: { sentCount: count + 1, sentDate: now, dailyLimit },
    });
    return updated.count ? { ok: true as const } : { ok: false as const, error: 'Email limit changed; please retry.' };
}

export async function releaseSendSlot(projectId: string, now = new Date()) {
    const state = await prisma.projectEmailDeliverability.findUnique({ where: { projectId }, select: { sentCount: true, sentDate: true } });
    if (!state || !state.sentDate || state.sentDate.toISOString().slice(0, 10) !== now.toISOString().slice(0, 10) || state.sentCount <= 0) return;
    await prisma.projectEmailDeliverability.updateMany({ where: { projectId, sentCount: state.sentCount }, data: { sentCount: state.sentCount - 1 } });
}
