import { getBundledBrandLogo, getStoredBrandLogo } from '@/lib/brand/logo';

export async function GET() {
  try {
    const logo = await getStoredBrandLogo();
    return new Response(new Uint8Array(logo), {
      headers: {
        'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
        'Content-Type': 'image/png',
      },
    });
  } catch {
    const logo = await getBundledBrandLogo();
    return new Response(new Uint8Array(logo), {
      headers: {
        'Cache-Control': 'public, max-age=300',
        'Content-Type': 'image/png',
      },
    });
  }
}
