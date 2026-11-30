// The CMS's environment (docs/design/content.md §4, §6). Read once; a missing value stops the
// app at boot with the names of what is missing.
import { z } from 'zod';

const Env = z.object({
  /** The cms_rw role, whose search_path is the `cms` schema (ADR-0003). */
  DATABASE_URL: z.url(),
  /** Signs Payload's own tokens; editors never use them (C6), but Payload requires one. */
  PAYLOAD_SECRET: z.string().min(32),
  /** Where the CMS is reached in the browser; Identity sends editors back here. */
  CMS_URL: z.url(),
  IDENTITY_URL: z.url(),
  /** Projects confirms gallery consent at publish (compliance.md K6); without it none publish. */
  CORE_API_URL: z.url().optional(),
  /** Where browsers reach Identity for staff sign-in; defaults to IDENTITY_URL (local). */
  IDENTITY_PUBLIC_URL: z.url().optional(),
  /** `web`, told to refresh its cache when content is published (C4). */
  WEB_URL: z.url(),
  WEB_REVALIDATE_SECRET: z.string().min(24),
  /** CMS images go to S3 under `public/cms/`; unset in tests, which upload nothing. */
  MEDIA_BUCKET: z.string().min(3).optional(),
  MEDIA_PUBLIC_BASE_URL: z.url().optional(),
  AWS_REGION: z.string().default('ap-south-1'),
  AWS_ENDPOINT_URL_S3: z.url().optional(),
});

export type CmsEnv = z.infer<typeof Env>;

export function readEnv(source: Record<string, string | undefined> = process.env): CmsEnv {
  const parsed = Env.safeParse(source);
  if (!parsed.success) {
    const names = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new Error(`The CMS is missing configuration: ${names}`);
  }
  return parsed.data;
}
