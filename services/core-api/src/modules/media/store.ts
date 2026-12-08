// Object storage behind an interface (docs/design/media.md §6, ADR-0022 T7): S3 in AWS and on
// LocalStack locally; an in-memory store for tests.
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NotFound,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export interface SignedUpload {
  url: string;
  /** The client must send exactly these headers with its PUT. */
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface MediaStore {
  presignPut(
    key: string,
    contentType: string,
    sizeBytes: number,
    ttlSeconds: number,
  ): Promise<SignedUpload>;
  /** Size and content type of a stored object, or undefined when it does not exist. */
  head(key: string): Promise<{ sizeBytes: number; contentType: string } | undefined>;
  /** The first `length` bytes of a stored object (fewer when it is shorter). */
  peek(key: string, length: number): Promise<Uint8Array>;
  presignGet(key: string, ttlSeconds: number, options?: ReadOptions): Promise<string>;
  publicUrl(key: string): string;
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  /** Deleting a missing object is not an error. */
  delete(key: string): Promise<void>;
}

/** How a signed read is served (R1-52): its type pinned, and saved rather than shown if `download`. */
export interface ReadOptions {
  contentType?: string;
  download?: boolean;
}

export interface S3StoreOptions {
  bucket: string;
  /** Where public objects are served from: CloudFront in AWS, the LocalStack bucket URL locally. */
  publicBaseUrl: string;
  /**
   * Where clients reach the storage, when core-api reaches it at another address (a container's
   * inner one, `AWS_ENDPOINT_URL_S3`): signed uploads and reads are made for this address, since a
   * signature covers the host. Unset, they are made for the address core-api itself uses.
   */
  signingEndpoint?: string | undefined;
  client?: S3Client;
  /** Signs the links (tests); by default `client`, or one at `signingEndpoint`. */
  signer?: S3Client;
}

export function s3MediaStore(options: S3StoreOptions): MediaStore {
  // LocalStack serves buckets by path; AWS_ENDPOINT_URL_S3 points the SDK at it. Checksums only
  // when required: by default the SDK signs an empty-body CRC32 into presigned PUTs, which makes
  // every real upload fail.
  const client =
    options.client ??
    new S3Client({
      forcePathStyle: Boolean(process.env.AWS_ENDPOINT_URL_S3),
      requestChecksumCalculation: 'WHEN_REQUIRED',
    });
  // Signing calls nothing: only the links' address differs from the client that reads and writes.
  const signer =
    options.signer ??
    (options.signingEndpoint
      ? new S3Client({
          endpoint: options.signingEndpoint,
          forcePathStyle: true,
          requestChecksumCalculation: 'WHEN_REQUIRED',
        })
      : client);
  const Bucket = options.bucket;
  return {
    async presignPut(key, contentType, sizeBytes, ttlSeconds) {
      const command = new PutObjectCommand({
        Bucket,
        Key: key,
        ContentType: contentType,
        ContentLength: sizeBytes,
      });
      const url = await getSignedUrl(signer, command, {
        expiresIn: ttlSeconds,
        signableHeaders: new Set(['content-type', 'content-length']),
      });
      return {
        url,
        headers: { 'content-type': contentType, 'content-length': String(sizeBytes) },
        expiresAt: new Date(Date.now() + ttlSeconds * 1000),
      };
    },
    async head(key) {
      try {
        const out = await client.send(new HeadObjectCommand({ Bucket, Key: key }));
        return { sizeBytes: out.ContentLength ?? 0, contentType: out.ContentType ?? '' };
      } catch (error) {
        if (error instanceof NotFound || (error as { name?: string }).name === 'NotFound') {
          return undefined;
        }
        throw error;
      }
    },
    async peek(key, length) {
      const out = await client.send(
        new GetObjectCommand({ Bucket, Key: key, Range: `bytes=0-${length - 1}` }),
      );
      return out.Body ? await out.Body.transformToByteArray() : new Uint8Array();
    },
    presignGet: (key, ttlSeconds, options = {}) =>
      getSignedUrl(
        signer,
        new GetObjectCommand({
          Bucket,
          Key: key,
          ...(options.contentType ? { ResponseContentType: options.contentType } : {}),
          ...(options.download ? { ResponseContentDisposition: 'attachment' } : {}),
        }),
        { expiresIn: ttlSeconds },
      ),
    publicUrl: (key) => `${options.publicBaseUrl.replace(/\/$/, '')}/${key}`,
    async put(key, body, contentType) {
      await client.send(
        new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType }),
      );
    },
    async get(key) {
      const out = await client.send(new GetObjectCommand({ Bucket, Key: key }));
      return out.Body ? await out.Body.transformToByteArray() : new Uint8Array();
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },
  };
}

/** Tests: bytes in a map, URLs that name the key (and `?download`). `upload` plays the client's PUT. */
export function memoryMediaStore() {
  const objects = new Map<string, { body: Uint8Array; contentType: string }>();
  const store: MediaStore & {
    objects: typeof objects;
    upload(key: string, body: Uint8Array, contentType: string): void;
  } = {
    objects,
    upload(key, body, contentType) {
      objects.set(key, { body, contentType });
    },
    async presignPut(key, contentType, sizeBytes, ttlSeconds) {
      return {
        url: `memory://put/${key}`,
        headers: { 'content-type': contentType, 'content-length': String(sizeBytes) },
        expiresAt: new Date(Date.now() + ttlSeconds * 1000),
      };
    },
    async head(key) {
      const object = objects.get(key);
      return object
        ? { sizeBytes: object.body.byteLength, contentType: object.contentType }
        : undefined;
    },
    async peek(key, length) {
      return (objects.get(key)?.body ?? new Uint8Array()).slice(0, length);
    },
    presignGet: async (key, _ttl, options) =>
      `memory://get/${key}${options?.download ? '?download' : ''}`,
    publicUrl: (key) => `memory://public/${key}`,
    async put(key, body, contentType) {
      objects.set(key, { body, contentType });
    },
    async get(key) {
      const object = objects.get(key);
      if (!object) throw new Error(`no object ${key}`);
      return object.body;
    },
    async delete(key) {
      objects.delete(key);
    },
  };
  return store;
}
