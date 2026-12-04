import { NextResponse } from 'next/server';

import { hasBearerSecret } from '@/lib/rate-limit';
import { getMailboxAdapter } from '@/lib/messaging/mailbox-adapters';
import { ingestInbound, applyStatusUpdates } from '@/lib/messaging/ingest';
import { recordDeliverabilityEvent } from '@/lib/leads/deliverability';

export async function POST(request: Request, context: { params: Promise<{ provider: string }> }) {
  if (!hasBearerSecret(request, process.env.CRON_SECRET)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  const { provider } = await context.params;
  const body = await request.text();
  let payload: unknown;
  try {
    payload = JSON.parse(body) as unknown;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }
  const projectId = request.headers.get('x-appweaver-project-id');
  if (!projectId || !payload) return NextResponse.json({ error: 'Project scope and JSON payload are required.' }, { status: 400 });
  try {
    const adapter = getMailboxAdapter(provider);
    const verified = adapter.validateWebhook({ headers: request.headers, body, payload });
    if (!verified.ok) return NextResponse.json({ error: verified.error }, { status: 401 });
    const events = adapter.normalize(payload, projectId);
    for (const event of events) {
      if (event.kind === 'inbound') await ingestInbound({ type: 'PROJECT', projectId }, event.message);
      else {
        await applyStatusUpdates([event.update]);
        if (event.email) await recordDeliverabilityEvent({ projectId: event.projectId, email: event.email, eventId: event.eventId, type: event.update.error });
      }
    }
    return NextResponse.json({ ok: true, processed: events.length });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Mailbox adapter configuration error.' }, { status: 422 });
  }
}

export async function GET(request: Request, context: { params: Promise<{ provider: string }> }) {
  const { provider } = await context.params;
  if (provider !== 'microsoft-graph') return NextResponse.json({ error: 'Validation is only supported for Microsoft Graph.' }, { status: 404 });
  const token = new URL(request.url).searchParams.get('validationToken');
  if (!token || !process.env.MICROSOFT_GRAPH_CLIENT_STATE) return NextResponse.json({ error: 'Graph validation configuration is missing.' }, { status: 400 });
  return new Response(token, { status: 200, headers: { 'content-type': 'text/plain' } });
}
