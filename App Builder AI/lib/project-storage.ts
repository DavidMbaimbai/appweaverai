import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';

export type ProjectStorageConfig = {
  provider: 'S3' | 'R2' | 'GCS';
  bucketName: string;
  region: string | null;
};

const clients = new Map<string, S3Client>();

function getClient(config: ProjectStorageConfig) {
  const region = config.region || process.env.AWS_REGION || 'us-east-1';
  const endpoint =
    config.provider === 'R2'
      ? process.env.R2_ENDPOINT?.trim()
      : config.provider === 'GCS'
        ? process.env.GCS_S3_ENDPOINT?.trim() || 'https://storage.googleapis.com'
        : process.env.PROJECT_STORAGE_ENDPOINT?.trim();
  const key = `${region}:${endpoint ?? ''}`;
  let client = clients.get(key);
  if (!client) {
    client = new S3Client({ region, ...(endpoint ? { endpoint } : {}) });
    clients.set(key, client);
  }
  return client;
}

export async function getProjectObjectStream(
  config: ProjectStorageConfig,
  key: string,
): Promise<AsyncIterable<Uint8Array | string>> {
  const response = await getClient(config).send(
    new GetObjectCommand({ Bucket: config.bucketName, Key: key }),
  );
  if (!response.Body) throw new Error('Stored project object is empty.');
  return response.Body as unknown as AsyncIterable<Uint8Array | string>;
}
