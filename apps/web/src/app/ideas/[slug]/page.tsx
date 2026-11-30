// An ideas article (docs/design/content.md §2): a real room photograph first, then the story. In
// the site's look (TF-UI-40): the photograph at 3:2 in a rounded frame, its own `data-ds` root, as
// the story after it is the CMS's rich text (legacy markup).
import { contentPath } from '@platform/contracts/content';
import type { Metadata } from 'next';
import { PageFrame } from '../../../components/page-frame';
import { publicContent } from '../../../i18n/messages/public-content';
import { getT } from '../../../i18n/server';
import { metadataFor, pageOr404, siteUrl } from '../../../lib/content';
import { RichText, safeHref } from '../../../lib/rich-text';
import { article } from '../../../lib/structured-data';
import { populated, type Article, type Media } from '../../../lib/types';

type Props = { params: Promise<{ slug: string }> };
const path = (slug: string) => contentPath.prefixed('articles', slug);
const load = (slug: string) => pageOr404<Article>('articles', slug, path(slug));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const story = await load(slug);
  return metadataFor(story, path(slug), story.excerpt);
}

export default async function ArticleView({ params }: Props) {
  const [{ slug }, t] = await Promise.all([params, getT(publicContent)]);
  const story = await load(slug);
  const cover = populated<Media>(story.cover);
  const coverUrl = safeHref(cover?.sizes?.['hero']?.url ?? cover?.url ?? undefined);
  return (
    <PageFrame
      siteUrl={siteUrl()}
      crumbs={[{ name: story.title, path: path(slug) }]}
      structuredData={[
        article(siteUrl(), {
          title: story.title,
          description: story.excerpt,
          path: path(slug),
          published: story.createdAt,
          modified: story.updatedAt,
          author: story.author ?? null,
          image: coverUrl,
        }),
      ]}
      eyebrow={t('ideas')}
      title={story.title}
      lede={story.excerpt}
    >
      {coverUrl ? (
        <figure data-ds className="mb-10 overflow-hidden rounded-3xl shadow-lg">
          <img
            className="aspect-[3/2] w-full object-cover"
            src={coverUrl}
            alt={cover?.alt ?? ''}
            width={1600}
            height={1067}
            fetchPriority="high"
          />
        </figure>
      ) : null}
      <RichText value={story.body} />
    </PageFrame>
  );
}
