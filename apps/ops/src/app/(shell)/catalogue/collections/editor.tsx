// The collection editor (catalogue.md §3, marketplace-operations.md M3): its slug, title and
// description, its products in order, the category pages it shows on, and its style and room tags
// (style-quiz.md §2: they order collections for a shopper's style); beside it, the moves its state
// allows. Staff who only read the catalogue see the same form, disabled. A collection holds either
// curated products or a search rule (recommendations.md RC5).
// In the admin's look (TF-UI-40): each part in an admin card, ticks and moves in the kit's.
import { CHECK, CHECK_BOX, FIELDSET, HINT, LEGEND, STEP_FORM } from '../../../../components/ds';
import {
  Badge,
  Button,
  Card,
  Input,
  TextArea,
  type SelectOption,
} from '../../../../components/kit';
import type { RuleCategory } from '../../../../lib/collection-rules';
import {
  COLLECTION_STATUS,
  collectionMove,
  collectionMoves,
  MAX_PLACEMENTS,
  type Collection,
  type OrderItem,
} from '../../../../lib/collections';
import { MAX_COLLECTION_TAGS, type TermOption } from '../../../../lib/style';
import { changeCollectionStatus, saveCollection } from './actions';
import { ProductOrder } from './product-order';
import { CollectionKindSwitch, RuleBuilder, type CollectionKind } from './rule-builder';

/** The editor's cards, one under the other; a fieldset, so reading staff get it disabled. */
// i18n-ignore: class names
const CARDS = 'm-0 flex min-w-0 flex-col gap-6 border-0 p-0';

/** The details' fields, one under the other, as wide as their card. */
// i18n-ignore: class names
const FIELDS = 'flex min-w-0 flex-col gap-4';

export function CollectionEditor({
  collection,
  items,
  placements,
  styles,
  rooms,
  canManage,
  kind,
  ruleCategories,
  ruleProblems,
}: {
  collection: Collection | null;
  items: OrderItem[];
  /** The categories it may be placed on, labelled by their path. */
  placements: SelectOption[];
  /** The styles and rooms it may be tagged with (the active ones, and any it already has). */
  styles: TermOption[];
  rooms: TermOption[];
  canManage: boolean;
  /** The side the editor opens on. */
  kind: CollectionKind;
  /** The categories a rule may draw from, with their facets. */
  ruleCategories: RuleCategory[];
  /** core-api's refusal of the rule, as text by field. */
  ruleProblems: Record<string, string>;
}) {
  const placed = new Set(collection?.categoryIds ?? []);
  const tags = [
    { name: 'style', legend: 'Styles', options: styles, chosen: new Set(collection?.styles) },
    { name: 'room', legend: 'Rooms', options: rooms, chosen: new Set(collection?.rooms) },
  ];
  return (
    <form action={saveCollection} aria-label="Edit the collection" className="min-w-0">
      <input type="hidden" name="collectionId" value={collection?.id ?? ''} />
      <fieldset disabled={!canManage} className={CARDS}>
        <Card title="Details">
          <div className={FIELDS}>
            <Input
              label="Slug"
              name="slug"
              required
              minLength={2}
              maxLength={120}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              defaultValue={collection?.slug ?? ''}
              hint="Its web address: lowercase words joined by hyphens, like monsoon-kitchens"
              autoComplete="off"
            />
            <Input
              label="Title"
              name="title"
              required
              minLength={2}
              maxLength={120}
              defaultValue={collection?.title ?? ''}
            />
            <TextArea
              label="Description (optional)"
              name="description"
              maxLength={2000}
              rows={3}
              defaultValue={collection?.description ?? ''}
            />
          </div>
        </Card>
        <Card title="Products">
          <CollectionKindSwitch
            initial={kind}
            curated={
              <>
                <p className={HINT}>
                  The storefront shows only the live ones, in this order. Publishing needs every
                  product live.
                </p>
                {/* A save changes `updatedAt`, so the list starts again from what was saved. */}
                <ProductOrder key={collection?.updatedAt ?? 'new'} initial={items} />
              </>
            }
            smart={
              <RuleBuilder
                key={collection?.updatedAt ?? 'new'}
                categories={ruleCategories}
                rule={collection?.rule ?? null}
                problems={ruleProblems}
              />
            }
          />
        </Card>
        <Card
          title="Category pages"
          description={`It shows above the results on each page chosen, while published; up to ${MAX_PLACEMENTS}. The homepage’s featured collections are the CMS’s.`}
        >
          {placements.length === 0 ? (
            <p className={HINT}>The catalogue has no categories yet.</p>
          ) : (
            <fieldset className={FIELDSET}>
              <legend className={LEGEND}>Show on</legend>
              {placements.map((option) => (
                <label key={option.value} className={CHECK}>
                  <input
                    type="checkbox"
                    name="categoryId"
                    value={option.value}
                    defaultChecked={placed.has(option.value)}
                    className={CHECK_BOX}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
            </fieldset>
          )}
        </Card>
        <Card
          title="Style and room"
          description={`Shoppers who took the style quiz see collections with their style or rooms first. Up to ${MAX_COLLECTION_TAGS} of each; none leaves the order as it is.`}
        >
          {tags.map((group) =>
            group.options.length === 0 ? (
              <p key={group.name} className={HINT}>
                No {group.legend.toLowerCase()} yet: add them under Styles and rooms.
              </p>
            ) : (
              <fieldset key={group.name} className={FIELDSET}>
                <legend className={LEGEND}>{group.legend}</legend>
                {group.options.map((option) =>
                  option.archived ? (
                    // core-api takes active ones only: shown, not sent, so saving removes it.
                    <label key={option.value} className={CHECK}>
                      <input type="checkbox" checked disabled readOnly className={CHECK_BOX} />
                      <span>
                        {option.label}: <span className={HINT}>removed when you save</span>
                      </span>
                    </label>
                  ) : (
                    <label key={option.value} className={CHECK}>
                      <input
                        type="checkbox"
                        name={group.name}
                        value={option.value}
                        defaultChecked={group.chosen.has(option.value)}
                        className={CHECK_BOX}
                      />
                      <span>{option.label}</span>
                    </label>
                  ),
                )}
              </fieldset>
            ),
          )}
        </Card>
        {canManage && (
          <div>
            <Button type="submit">{collection ? 'Save collection' : 'Create collection'}</Button>
          </div>
        )}
      </fieldset>
    </form>
  );
}

export function CollectionStateCard({
  collection,
  canManage,
}: {
  collection: Collection;
  canManage: boolean;
}) {
  const status = COLLECTION_STATUS[collection.status];
  return (
    <Card title="State" description="Each change is audited with your name.">
      <div>
        <Badge tone={status.tone}>{status.label}</Badge>
      </div>
      {canManage ? (
        <div className="flex flex-col gap-4">
          {collectionMoves(collection.status).map((to) => {
            const move = collectionMove(collection.status, to);
            return (
              <form
                key={to}
                action={changeCollectionStatus}
                className={`${STEP_FORM} border-t border-border pt-4`}
              >
                <input type="hidden" name="collectionId" value={collection.id} />
                <input type="hidden" name="status" value={to} />
                <p className={HINT}>{move.hint}</p>
                <Button type="submit" variant={to === 'published' ? 'primary' : 'secondary'}>
                  {move.label}
                </Button>
              </form>
            );
          })}
        </div>
      ) : (
        <p className={HINT}>Your role can see this collection but not change it.</p>
      )}
    </Card>
  );
}
