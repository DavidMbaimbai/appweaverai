import fs from 'node:fs/promises';
import path from 'node:path';

import {
  getVideoObjectBytes,
  headVideoObject,
  putVideoObject,
} from '@/lib/video/storage';

export const BRAND_LOGO_STORAGE_KEY = 'brand/logo-mark.png';

let cachedLogo: Buffer | null = null;

async function readBundledLogo() {
  return fs.readFile(path.join(process.cwd(), 'public', 'brand', 'logo-mark.png'));
}

/** Ensures the canonical brand mark is available in shared media storage. */
export async function getStoredBrandLogo(): Promise<Buffer> {
  if (cachedLogo) return cachedLogo;

  if (await headVideoObject(BRAND_LOGO_STORAGE_KEY)) {
    cachedLogo = await getVideoObjectBytes(BRAND_LOGO_STORAGE_KEY);
    return cachedLogo;
  }

  const logo = await readBundledLogo();
  await putVideoObject(BRAND_LOGO_STORAGE_KEY, logo, 'image/png');
  cachedLogo = logo;
  return logo;
}

export async function getBundledBrandLogo() {
  return readBundledLogo();
}
