// A material guide (docs/design/content.md §2): how to choose a material, as an article.
import { contentPath } from '@platform/contracts/content';
import type { Metadata } from 'next';
import { PageFrame } from '../../../components/page-frame';
import { publicContent } from '../../../i18n/messages/public-content';
import { getT } from '../../../i18n/server';
import { metadataFor, pageOr404, siteUrl } from '../../../lib/content';
import { RichText } from '../../../lib/rich-text';
import { article } from '../../../lib/structured-data';
import type { MaterialGuide } from '../../../lib/types';

type Props = { params: Promise<{ slug: string }> };
const path = (slug: string) => contentPath.prefixed('material-guides', slug);
const load = (slug: string) => pageOr404<MaterialGuide>('material-guides', slug, path(slug));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const guide = await load(slug);
  return metadataFor(guide, path(slug), guide.title);
}

export default async function MaterialGuideView({ params }: Props) {
  const [{ slug }, t] = await Promise.all([params, getT(publicContent)]);
  const guide = await load(slug);
  return (
    <PageFrame
      siteUrl={siteUrl()}
      crumbs={[{ name: guide.title, path: path(slug) }]}
      structuredData={[
        article(siteUrl(), {
          title: guide.title,
          description: guide.meta?.description ?? guide.title,
          path: path(slug),
          published: guide.createdAt,
          modified: guide.updatedAt,
        }),
      ]}
      eyebrow={t('materialGuide')}
      title={guide.title}
    >
      <RichText value={guide.body} />
    </PageFrame>
  );
}
