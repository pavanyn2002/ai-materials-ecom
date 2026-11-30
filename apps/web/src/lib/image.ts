// An image as core-api's media answers it (the catalogue's and the service pages' pictures): the
// original and its renditions, which may still be rendering.
import { z } from 'zod';

export const Image = z.object({
  id: z.string(),
  url: z.string(),
  thumb: z.string().nullable(),
  medium: z.string().nullable(),
});
export type Image = z.infer<typeof Image>;
