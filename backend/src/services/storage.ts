import { DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from '../config';
import { HttpError } from '../lib/http';

/** Private file storage. Files are only ever reached through links that expire. */
export interface Storage {
  uploadUrl(key: string): Promise<string>;
  downloadUrl(key: string): Promise<string>;
  /** Size in bytes, or null when the file does not exist. */
  size(key: string): Promise<number | null>;
  remove(keys: string[]): Promise<void>;
}

const LINK_SECONDS = 900;

class S3Storage implements Storage {
  private readonly client = new S3Client({
    region: config.storage.region,
    endpoint: config.storage.endpoint,
    // Otherwise upload links carry the checksum of an empty file and real uploads are refused.
    requestChecksumCalculation: 'WHEN_REQUIRED',
  });
  constructor(private readonly bucket: string) {}

  uploadUrl(key: string) {
    return getSignedUrl(this.client, new PutObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: LINK_SECONDS });
  }
  downloadUrl(key: string) {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: LINK_SECONDS });
  }
  async size(key: string) {
    try {
      return (await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }))).ContentLength ?? 0;
    } catch (err: any) {
      if (err?.$metadata?.httpStatusCode === 404) return null;
      throw err;
    }
  }
  async remove(keys: string[]) {
    for (let i = 0; i < keys.length; i += 1000) {
      const result = await this.client.send(new DeleteObjectsCommand({
        Bucket: this.bucket, Delete: { Objects: keys.slice(i, i + 1000).map(Key => ({ Key })), Quiet: true },
      }));
      if (result.Errors?.length) throw new Error('Some stored files could not be deleted');
    }
  }
}

let storage: Storage | null = config.storage.bucket ? new S3Storage(config.storage.bucket) : null;

export function getStorage(): Storage {
  if (!storage) throw new HttpError(503, 'Recording storage is not set up on the server');
  return storage;
}

/** For tests. */
export const setStorage = (s: Storage | null) => { storage = s; };
