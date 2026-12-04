import { NextResponse } from 'next/server';
import { hasBearerSecret } from '@/lib/rate-limit';
import { processDueCampaignSteps } from '@/lib/actions/campaign-sequences';

export async function POST(request: Request) {
  if (!hasBearerSecret(request, process.env.CRON_SECRET)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  return NextResponse.json({ ok: true, ...(await processDueCampaignSteps()) });
}
