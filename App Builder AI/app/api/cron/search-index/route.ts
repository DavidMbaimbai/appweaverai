import { NextResponse } from 'next/server';

import { indexProjectFiles } from '@/lib/search/indexer';
import { monitoredCron } from '@/lib/monitoring/cron';
import { hasBearerSecret } from '@/lib/rate-limit';

export const maxDuration = 300;

export const GET = monitoredCron('search-index', async (request) => {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET is not configured.' }, { status: 500 });
  }
  if (!hasBearerSecret(request, cronSecret)) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: 'Database not configured.' }, { status: 500 });
  }
  return NextResponse.json({ success: true, ...(await indexProjectFiles()) });
});
