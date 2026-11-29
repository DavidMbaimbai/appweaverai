import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/** Presigned playback/download links live this long. */
export const VIDEO_URL_TTL_SECONDS = 300;

export function getVideoStorageConfig():
  | { ok: true; bucket: string; region: string; endpoint?: string }
  | { ok: false; reason: string } {
  const bucket =
    process.env.MEDIA_S3_BUCKET?.trim() ||
    process.env.VIDEO_S3_BUCKET?.trim() ||
    process.env.MARKETING_S3_BUCKET?.trim();
  if (!bucket) {
    return { ok: false, reason: 'Media storage is not configured (set MEDIA_S3_BUCKET).' };
  }
  const endpoint = process.env.MEDIA_S3_ENDPOINT?.trim() || process.env.R2_ENDPOINT?.trim();
  return {
    ok: true,
    bucket,
    region: process.env.VIDEO_S3_REGION?.trim() || process.env.VIDEO_BEDROCK_REGION?.trim() || 'us-east-1',
    ...(endpoint ? { endpoint } : {}),
  };
}

let client: S3Client | undefined;
let clientKey: string | undefined;

function s3(region: string, endpoint?: string) {
  const key = `${region}:${endpoint ?? ''}`;
  if (!client || clientKey !== key) {
    client = new S3Client({ region, ...(endpoint ? { endpoint } : {}) });
    clientKey = key;
  }
  return client;
}

function requireConfig() {
  const config = getVideoStorageConfig();
  if (!config.ok) throw new Error(config.reason);
  return config;
}

export async function headVideoObject(key: string): Promise<boolean> {
  const { bucket, region, endpoint } = requireConfig();
  try {
    await s3(region, endpoint).send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch (error) {
    const err = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    if (err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404) return false;
    throw error;
  }
}

/** Stored object size in bytes, or null when it does not exist. */
export async function getVideoObjectSize(key: string): Promise<number | null> {
  const { bucket, region, endpoint } = requireConfig();
  try {
    const head = await s3(region, endpoint).send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return head.ContentLength ?? null;
  } catch (error) {
    const err = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    if (err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404) return null;
    throw error;
  }
}

export async function putVideoObject(key: string, body: Buffer, contentType: string) {
  const { bucket, region, endpoint } = requireConfig();
  await s3(region, endpoint).send(
    new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
  );
}

export async function getVideoObjectBytes(key: string): Promise<Buffer> {
  const { bucket, region, endpoint } = requireConfig();
  const response = await s3(region, endpoint).send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!response.Body) throw new Error('Stored object is empty.');
  return Buffer.from(await response.Body.transformToByteArray());
}

export async function presignVideoUrl(
  key: string,
  options: { download?: boolean; filename?: string; expiresIn?: number } = {},
): Promise<string> {
  const { bucket, region, endpoint } = requireConfig();
  return getSignedUrl(
    s3(region, endpoint),
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ResponseContentType: key.endsWith('.mp4') ? 'video/mp4' : undefined,
      ResponseContentDisposition: options.download
        ? `attachment; filename="${(options.filename ?? 'video.mp4').replace(/[^\w.-]/g, '_')}"`
        : 'inline',
    }),
    { expiresIn: options.expiresIn ?? VIDEO_URL_TTL_SECONDS },
  );
}
