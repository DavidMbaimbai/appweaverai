'use server';

import { getCachedSession } from '@/lib/auth/cached';
import { prisma } from '@/lib/prisma';
import { projectAccessWhere } from '@/lib/projects/access';
import { withinSendWindow } from '@/lib/leads/deliverability';

export async function saveCampaignSequenceAction(input: {
  projectId: string;
  campaignId?: string;
  name: string;
  brief?: string;
  steps: Array<{ subject: string; body: string; delayHours?: number }>;
}) {
  const userId = (await getCachedSession())?.user?.id;
  if (!userId) return { ok: false as const, error: 'Unauthorized.' };
  const project = await prisma.project.findFirst({ where: { id: input.projectId, ...projectAccessWhere(userId) }, select: { id: true } });
  if (!project) return { ok: false as const, error: 'Project not found.' };
  const steps = input.steps.slice(0, 20).map((step, position) => ({
    position,
    subject: String(step.subject ?? '').trim().slice(0, 150),
    body: String(step.body ?? '').trim().slice(0, 5000),
    delayHours: Math.max(0, Math.min(720, Number(step.delayHours ?? 0))),
    requiresApproval: true,
  }));
  if (!steps.length || steps.some((s) => !s.subject || !s.body)) return { ok: false as const, error: 'Each sequence step needs a subject and body.' };
  const campaign = input.campaignId
    ? await prisma.projectCampaign.findFirst({ where: { id: input.campaignId, projectId: project.id, userId } })
    : null;
  if (input.campaignId && !campaign) return { ok: false as const, error: 'Campaign not found.' };
  const saved = campaign
    ? await prisma.$transaction(async (tx) => {
        await tx.campaignSequenceStep.deleteMany({ where: { campaignId: campaign.id } });
        return tx.projectCampaign.update({ where: { id: campaign.id }, data: { name: input.name.trim().slice(0, 120), brief: input.brief?.slice(0, 1500) ?? '', status: 'DRAFT', sequenceSteps: { create: steps } } });
      })
    : await prisma.projectCampaign.create({ data: { projectId: project.id, userId, name: input.name.trim().slice(0, 120), brief: input.brief?.slice(0, 1500) ?? '', sequenceSteps: { create: steps } } });
  return { ok: true as const, campaignId: saved.id };
}

export async function setCampaignPausedAction(campaignId: string, paused: boolean) {
  const userId = (await getCachedSession())?.user?.id;
  if (!userId) return { ok: false as const, error: 'Unauthorized.' };
  const updated = await prisma.projectCampaign.updateMany({ where: { id: campaignId, userId }, data: { status: paused ? 'PAUSED' : 'SCHEDULED' } });
  return updated.count ? { ok: true as const } : { ok: false as const, error: 'Campaign not found.' };
}

export async function enrollLeadInCampaignAction(campaignId: string, leadId: string) {
  const userId = (await getCachedSession())?.user?.id;
  if (!userId) return { ok: false as const, error: 'Unauthorized.' };
  const campaign = await prisma.projectCampaign.findFirst({ where: { id: campaignId, userId }, select: { id: true, projectId: true } });
  const lead = await prisma.lead.findFirst({ where: { id: leadId, projectId: campaign?.projectId }, select: { id: true, optedOut: true } });
  if (!campaign || !lead) return { ok: false as const, error: 'Campaign or lead not found.' };
  if (lead.optedOut) return { ok: false as const, error: 'Opted-out leads cannot be enrolled.' };
  await prisma.campaignEnrollment.upsert({
    where: { campaignId_leadId: { campaignId, leadId } },
    create: { campaignId, leadId, nextRunAt: new Date() },
    update: { status: 'ACTIVE', nextRunAt: new Date() },
  });
  return { ok: true as const };
}

export async function processDueCampaignSteps(now = new Date(), limit = 50) {
  const enrollments = await prisma.campaignEnrollment.findMany({
    where: { status: 'ACTIVE', nextRunAt: { lte: now }, campaign: { status: { not: 'PAUSED' } } },
    orderBy: { nextRunAt: 'asc' },
    take: limit,
    include: { lead: true, campaign: { include: { sequenceSteps: { orderBy: { position: 'asc' } } } } },
  });
  let drafted = 0;
  for (const enrollment of enrollments) {
    const step = enrollment.campaign.sequenceSteps[enrollment.currentStep];
    if (!step || enrollment.lead.optedOut || enrollment.campaign.status === 'PAUSED') {
      await prisma.campaignEnrollment.update({ where: { id: enrollment.id }, data: { status: step ? 'STOPPED' : 'COMPLETED' } });
      continue;
    }
    if (!withinSendWindow(now, enrollment.campaign.timeZone, enrollment.campaign.quietStartHour, enrollment.campaign.quietEndHour)) continue;
    const sentToday = await prisma.leadEmailDraft.count({ where: { lead: { projectId: enrollment.campaign.projectId }, createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60_000) } } });
    if (sentToday >= enrollment.campaign.dailyLimit) continue;
    const claimed = await prisma.campaignEnrollment.updateMany({
      where: { id: enrollment.id, status: 'ACTIVE', currentStep: enrollment.currentStep, nextRunAt: { lte: now } },
      data: { nextRunAt: new Date(now.getTime() + 5 * 60_000) },
    });
    if (!claimed.count) continue;
    const draft = await prisma.leadEmailDraft.create({ data: { leadId: enrollment.leadId, subject: step.subject, body: step.body, status: 'DRAFT' } });
    const next = enrollment.campaign.sequenceSteps[enrollment.currentStep + 1];
    await prisma.campaignEnrollment.update({
      where: { id: enrollment.id },
      data: { currentStep: enrollment.currentStep + 1, lastDraftId: draft.id, nextRunAt: new Date(now.getTime() + (next?.delayHours ?? 0) * 60 * 60_000), status: next ? 'ACTIVE' : 'COMPLETED' },
    });
    drafted += 1;
  }
  return { drafted };
}
