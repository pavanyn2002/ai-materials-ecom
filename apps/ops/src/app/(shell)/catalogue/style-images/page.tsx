// The style quiz's photos (style-quiz.md §2, §4): each with its style, room, words and whether the
// quiz shows it, changed in its row; and a new one uploaded as a catalogue image. The quiz opens
// once enough photos are active (QUIZ_UNAVAILABLE below that).
// In the admin's look (TF-UI-40): the photos in a list card, the upload in a card beside it.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CatalogueImages } from '../../../../components/catalogue-images';
import {
  Alert,
  ListCard,
  OPS_CONTROL,
  OpsHead,
  Page,
  RECORD_LAYOUT,
} from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Select,
  TableScroll,
} from '../../../../components/kit';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import {
  DECK_PER_STYLE,
  deckReach,
  IMAGE_STATUS,
  MAX_ALT,
  QUIZ_MIN_PHOTOS,
  termOptions,
  type StyleImage,
  type StyleTerm,
} from '../../../../lib/style';
import { styleTermsOf } from '../data';
import { CatalogueTabs } from '../tabs';
import { addStyleImage, saveStyleImage } from './actions';

export const metadata: Metadata = { title: 'Style photos' };

const STATUS_OPTIONS = Object.entries(IMAGE_STATUS).map(([value, s]) => ({
  value,
  label: s.label,
}));
/** A select in a row: wide enough for its longest option. */
// i18n-ignore: class names
const ROW_SELECT = `${OPS_CONTROL} min-w-32`;

function ImageRow({
  image,
  index,
  terms,
  canManage,
}: {
  image: StyleImage;
  index: number;
  terms: StyleTerm[];
  canManage: boolean;
}) {
  const form = `style-image-${image.id}`;
  const status = IMAGE_STATUS[image.status];
  const n = index + 1;
  const pick = (name: 'style' | 'room', value: string) => (
    <select
      name={name}
      form={form}
      className={ROW_SELECT}
      defaultValue={value}
      aria-label={`Photo ${n}: ${name}`}
      disabled={!canManage}
    >
      {termOptions(terms, name, [value]).map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
  return (
    <tr>
      <td>
        <img
          src={`/files/${image.mediaId}`}
          alt={image.alt}
          width={64}
          height={80}
          className="h-20 w-16 rounded-control border border-border object-cover"
        />
      </td>
      <td>{pick('style', image.style)}</td>
      <td>{pick('room', image.room)}</td>
      <td>
        <input
          name="alt"
          form={form}
          className={`${OPS_CONTROL} min-w-48`}
          defaultValue={image.alt}
          required
          maxLength={MAX_ALT}
          aria-label={`Photo ${n}: words for people who cannot see it`}
          disabled={!canManage}
        />
      </td>
      <td>
        {canManage ? (
          <select
            name="status"
            form={form}
            className={ROW_SELECT}
            defaultValue={image.status}
            aria-label={`Photo ${n}: status`}
          >
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        ) : (
          <Badge tone={status.tone}>{status.label}</Badge>
        )}
      </td>
      {canManage && (
        <td data-align="end">
          <form id={form} action={saveStyleImage}>
            <input type="hidden" name="id" value={image.id} />
            <Button type="submit" variant="secondary" size="sm" aria-label={`Save photo ${n}`}>
              Save
            </Button>
          </form>
        </td>
      )}
    </tr>
  );
}

function ImageTable({
  images,
  terms,
  canManage,
}: {
  images: StyleImage[];
  terms: StyleTerm[];
  canManage: boolean;
}) {
  if (images.length === 0) {
    return (
      <EmptyState
        title="No photos yet"
        body="Add room photos that show one style clearly; the quiz needs a few of each."
      />
    );
  }
  return (
    <TableScroll label={`Style photos: ${images.length}`}>
      <table>
        <caption>Style photos: {images.length}</caption>
        <thead>
          <tr>
            <th scope="col">Photo</th>
            <th scope="col">Style</th>
            <th scope="col">Room</th>
            <th scope="col">Words</th>
            <th scope="col">Status</th>
            {canManage && (
              <th scope="col" data-align="end">
                <span className="sr-only">Save</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {images.map((image, index) => (
            <ImageRow
              key={`${image.id}-${image.updatedAt}`}
              image={image}
              index={index}
              terms={terms}
              canManage={canManage}
            />
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

function AddPhoto({ terms }: { terms: StyleTerm[] }) {
  return (
    <Card
      title="Add a photo"
      description="A room that shows one style clearly. It is public on the site."
    >
      <form action={addStyleImage} className="flex min-w-0 flex-col gap-3">
        <CatalogueImages name="mediaId" legend="Photo" max={1} initial={[]} />
        <Select
          label="Style"
          name="style"
          required
          placeholder="Choose a style"
          options={termOptions(terms, 'style')}
        />
        <Select
          label="Room"
          name="room"
          required
          placeholder="Choose a room"
          options={termOptions(terms, 'room')}
        />
        <Input
          label="Words for people who cannot see it"
          name="alt"
          required
          maxLength={MAX_ALT}
          hint="What the room shows, like: A pale oak living room with a linen sofa"
        />
        <Button type="submit" className="self-start">
          Add photo
        </Button>
      </form>
    </Card>
  );
}

export default async function StyleImagesPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:read')) notFound();
  const query = await searchParams;
  const [res, terms] = await Promise.all([
    coreApi(staff.token).GET('/admin/growth/style-images'),
    styleTermsOf(staff),
  ]);
  if (!res.data) throw new Error(`style images: HTTP ${res.response.status}`);
  const images = res.data.images;
  const active = images.filter((i) => i.status === 'active').length;
  const deck = deckReach(images, terms);
  const canManage = can(staff, 'catalogue:manage');
  const list = (
    <ListCard>
      <ImageTable images={images} terms={terms} canManage={canManage} />
    </ListCard>
  );
  return (
    <Page>
      <CatalogueTabs current="style-images" />
      <OpsHead
        title="Style photos"
        lede="The room photos the style quiz shows, each tagged with one style and one room. Shoppers like or pass on up to 24, at most 3 of a style. A retired photo stops counting in answers already given."
        counts={[{ key: 'active', value: active, label: 'in the quiz' }]}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      {!deck.open && (
        <Alert tone="danger" role="status">
          <strong>Quiz closed.</strong> It opens on the site with {QUIZ_MIN_PHOTOS} photos, at most{' '}
          {DECK_PER_STYLE} of a style, so with at least 4 styles. Now {deck.photos} count, over{' '}
          {deck.styles} {deck.styles === 1 ? 'style' : 'styles'}: only photos in the quiz, ready,
          and tagged with an active style and room.
        </Alert>
      )}
      {canManage ? (
        <div className={RECORD_LAYOUT}>
          {list}
          <AddPhoto terms={terms} />
        </div>
      ) : (
        list
      )}
    </Page>
  );
}
