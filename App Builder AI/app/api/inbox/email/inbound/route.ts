import { NextResponse } from 'next/server';

import { hasBearerSecret, limitOrResponse, clientIp } from '@/lib/rate-limit';
import { ingestLeadEmailReply, inboundLeadEmailSchema } from '@/lib/leads/inbound-email';

const MAX_BYTES = 20_000;

/** Provider-neutral normalized inbound email endpoint. Provider authentication belongs at the adapter boundary. */
export async function POST(request: Request) {
  if (!hasBearerSecret(request, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }
  const limited = await limitOrResponse(`lead-email-inbound:${clientIp(request)}`, 300, 60_000);
  if (limited) return limited;
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_BYTES) return NextResponse.json({ error: 'Payload too large.' }, { status: 413 });

  const parsed = inboundLeadEmailSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid normalized inbound email.' }, { status: 400 });
  const result = await ingestLeadEmailReply(parsed.data);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.error === 'lead-not-found' ? 404 : 422 });
  }
  return NextResponse.json(result);
}
