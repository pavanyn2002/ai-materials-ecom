// Product proposals in Seller Hub (marketplace-operations.md §2, §3, M4; seller-hub.md Q6): an
// upload row that matched no product proposed from the report, the form read into core-api's body,
// each state in words, and the owner's actions with core-api's answers in Seller Hub's words. The
// session, core-api and Next's redirect are faked.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  proposeFromUpload,
  proposeProduct,
  withdrawProposal,
} from '../src/app/(hub)/listings/proposals/actions';
import { buildReport, readUpload, type UploadResult } from '../src/lib/bulk-upload';
import { errorText, GENERIC_ERROR, noticeText } from '../src/lib/messages';
import {
  canWithdraw,
  MAX_PROPOSAL_PHOTOS,
  NOT_PROPOSED,
  photosText,
  PROPOSAL_STATUS,
  proposalBody,
  proposalDraft,
  proposalError,
  proposalPhotos,
} from '../src/lib/proposals';

const fake = vi.hoisted(() => ({ seller: vi.fn(), owner: vi.fn(), post: vi.fn() }));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));
vi.mock('../src/lib/session', () => ({
  requireSeller: fake.seller,
  requireOwner: fake.owner,
  coreApi: () => ({ POST: fake.post }),
}));

const ORG = 'org_0123456789ABCDEFGHJKMNPQRS';
const PROPOSAL = 'cpr_0123456789ABCDEFGHJKMNPQRS';
const CATEGORY = 'cat_0123456789ABCDEFGHJKMNPQRS';
const owner = {
  token: 't',
  userId: 'usr_1',
  displayName: null,
  org: { id: ORG, name: 'Kaveri Tiles', role: 'owner' },
  isOwner: true,
};
const member = { ...owner, org: { ...owner.org, role: 'member' }, isOwner: false };

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

async function redirectOf(action: Promise<unknown>): Promise<string> {
  const error = await action.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  const match = /^REDIRECT (.*)$/.exec((error as Error | null)?.message ?? '');
  if (!match) throw new Error('the action did not redirect');
  return match[1]!;
}

const refused = (code: string) => ({ data: undefined, error: { error: { code, message: 'No.' } } });

beforeEach(() => {
  for (const fn of Object.values(fake)) fn.mockReset();
  fake.seller.mockResolvedValue(owner);
  fake.owner.mockResolvedValue(owner);
  fake.post.mockResolvedValue({ data: { id: PROPOSAL, status: 'open' }, error: undefined });
});

const result = (over: Partial<UploadResult> & { line: number }): UploadResult => ({
  matchedBy: null,
  sku: null,
  title: null,
  outcome: 'unmatched',
  offerId: null,
  problems: [],
  ...over,
});
const problem = (code: string) => ({ field: 'model', code, message: `${code}.` });

describe('proposing from the upload report', () => {
  const file = readUpload(
    [
      'seller_sku,sku,gtin,brand,model,location_code,price',
      'A,,8901 2345 67890,Kajaria,Eternity Grey,BLR-1,1200',
      'B,,,Somany,Duragres,BLR-1,900',
      'C,NOPE-1,,,,BLR-1,1',
      'D,,123,Nitco,Marble Crema,BLR-1,1',
      'E,TILE-1,,,,BLR-1,1',
      'F,,,,,BLR-1,1',
    ].join('\n'),
  );
  const report = buildReport(file, [
    result({ line: 2, problems: [problem('gtin_unknown'), problem('no_match')] }),
    result({ line: 3, problems: [problem('ambiguous')] }),
    result({ line: 4, problems: [problem('sku_unknown')] }),
    result({ line: 5, problems: [problem('gtin_invalid'), problem('no_match')] }),
    result({ line: 6, outcome: 'create', matchedBy: 'sku', sku: 'TILE-1', title: 'Tile' }),
    result({ line: 7, problems: [problem('no_keys')] }),
  ]);

  it('keeps the brand, model and barcode each row gave', () => {
    expect(report.rows.map((r) => [r.line, r.brand, r.model, r.gtin])).toEqual([
      [2, 'Kajaria', 'Eternity Grey', '8901 2345 67890'],
      [3, 'Somany', 'Duragres', null],
      [4, null, null, null],
      [5, 'Nitco', 'Marble Crema', '123'],
      [6, null, null, null],
      [7, null, null, null],
    ]);
  });

  it('starts a proposal from a row that found no product, never from one the catalogue has', () => {
    expect(report.rows.map(proposalDraft)).toEqual([
      {
        title: 'Kajaria Eternity Grey',
        brand: 'Kajaria',
        model: 'Eternity Grey',
        gtin: '8901234567890',
      },
      // Several variants matched: the attribute cells choose one; the product exists.
      null,
      // Only an unknown SKU: the seller names the brand and model on the form.
      { title: '', brand: '', model: '', gtin: '' },
      // An unreadable barcode is left out.
      { title: 'Nitco Marble Crema', brand: 'Nitco', model: 'Marble Crema', gtin: '' },
      // Listed.
      null,
      // The row named no product at all.
      null,
    ]);
  });
});

describe('the proposal form', () => {
  const fields = (over: Record<string, string> = {}) => ({
    title: '',
    brand: ' Kajaria ',
    model: 'Eternity Grey',
    categoryId: '',
    hsn: '',
    gtin: '',
    note: '',
    ...over,
  });
  const error = (over: Record<string, string>) => {
    const read = proposalBody(fields(over));
    return 'error' in read ? read.error : null;
  };

  it('needs only the brand and model, naming the product after them', () => {
    expect(proposalBody(fields())).toEqual({
      body: { title: 'Kajaria Eternity Grey', brand: 'Kajaria', model: 'Eternity Grey' },
    });
  });

  it('reads every field, digits as people type them', () => {
    expect(
      proposalBody(
        fields({
          title: 'Kajaria Eternity Grey 600 x 600 mm',
          categoryId: CATEGORY,
          hsn: '6907 21',
          gtin: '8901-2345-67890',
          note: '  Matt and glossy.\r\nSix boxes a week. ',
        }),
      ),
    ).toEqual({
      body: {
        title: 'Kajaria Eternity Grey 600 x 600 mm',
        brand: 'Kajaria',
        model: 'Eternity Grey',
        categoryId: CATEGORY,
        hsn: '690721',
        gtin: '8901234567890',
        note: 'Matt and glossy.\nSix boxes a week.',
      },
    });
  });

  it('counts a line break once, as core-api does', () => {
    expect(error({ note: 'ab\r\n'.repeat(166) })).toBeNull();
    expect(error({ note: 'x'.repeat(501) })).toBe('note');
  });

  it('names the field that is wrong', () => {
    expect(error({ brand: ' ' })).toBe('brand');
    expect(error({ brand: 'B'.repeat(121) })).toBe('brand');
    expect(error({ model: '' })).toBe('model');
    expect(error({ model: 'M'.repeat(201) })).toBe('model');
    expect(error({ title: ' x ' })).toBe('title');
    expect(error({ title: 'T'.repeat(201) })).toBe('title');
    expect(error({ categoryId: 'tiles' })).toBe('form');
    expect(error({ hsn: '69072' })).toBe('hsn');
    expect(error({ hsn: 'HSN6907' })).toBe('hsn');
    expect(error({ gtin: '1234567' })).toBe('gtin');
    expect(error({ gtin: '123456789012345' })).toBe('gtin');
  });
});

describe('states and answers in words', () => {
  it('says where each proposal stands, and lets only an open one be withdrawn', () => {
    expect(PROPOSAL_STATUS.open.detail).toBe('We are looking at it.');
    expect(PROPOSAL_STATUS.accepted.detail).toBe(
      'Added to the catalogue as a draft: list it once it is published.',
    );
    expect(PROPOSAL_STATUS.rejected.tone).toBe('problem');
    expect(PROPOSAL_STATUS.withdrawn.label).toBe('Withdrawn');
    expect(canWithdraw({ status: 'open' })).toBe(true);
    for (const status of ['accepted', 'rejected', 'withdrawn'] as const) {
      expect(canWithdraw({ status })).toBe(false);
    }
  });

  it("puts core-api's codes in Seller Hub's words where the shared ones would mislead", () => {
    expect(proposalError('NOT_A_SELLER', 'propose')).toBe('proposal_not_seller');
    expect(proposalError('INVALID_TRANSITION', 'withdraw')).toBe('proposal_decided');
    expect(proposalError('CATEGORY_UNKNOWN', 'propose')).toBe('CATEGORY_NOT_FOUND');
    expect(proposalError('NOT_FOUND', 'propose')).toBe('CATEGORY_NOT_FOUND');
    expect(proposalError('NOT_FOUND', 'withdraw')).toBe('proposal_gone');
    expect(proposalError('PROPOSAL_EXISTS', 'propose')).toBe('PROPOSAL_EXISTS');
  });

  it('has its own words for every code a proposal can meet', () => {
    expect(noticeText('proposal_sent')).toMatch(/^Proposed\./);
    expect(noticeText('proposal_withdrawn')).toMatch(/^Proposal withdrawn\./);
    for (const code of [
      'brand',
      'model',
      'title',
      'hsn',
      'gtin',
      'note',
      'form',
      'owners_only',
      'ORG_CHANGED',
      'PROPOSAL_EXISTS',
      'CATEGORY_NOT_FOUND',
      'proposal_not_seller',
      'proposal_decided',
      'proposal_gone',
    ]) {
      expect(errorText(code), code).not.toBe(GENERIC_ERROR);
    }
  });
});

describe("the owner's actions", () => {
  const filled = { brand: 'Kajaria', model: 'Eternity Grey', gtin: '8901234567890' };

  it('proposes from the page and comes back with the notice', async () => {
    const to = await redirectOf(proposeProduct(form({ ...filled, categoryId: CATEGORY })));
    expect(to).toBe('/listings/proposals?notice=proposal_sent');
    expect(fake.owner).toHaveBeenCalledWith('/listings/proposals');
    expect(fake.post).toHaveBeenCalledWith('/v1/orgs/{orgId}/proposals', {
      params: { path: { orgId: ORG } },
      body: {
        title: 'Kajaria Eternity Grey',
        brand: 'Kajaria',
        model: 'Eternity Grey',
        categoryId: CATEGORY,
        gtin: '8901234567890',
      },
    });
  });

  it('sends nothing when the form is wrong, and says core-api’s refusals in our words', async () => {
    expect(await redirectOf(proposeProduct(form({ model: 'Eternity Grey' })))).toBe(
      '/listings/proposals?error=brand',
    );
    expect(fake.post).not.toHaveBeenCalled();
    fake.post.mockResolvedValueOnce(refused('PROPOSAL_EXISTS'));
    expect(await redirectOf(proposeProduct(form(filled)))).toBe(
      '/listings/proposals?error=PROPOSAL_EXISTS',
    );
    fake.post.mockResolvedValueOnce(refused('NOT_FOUND'));
    expect(await redirectOf(proposeProduct(form(filled)))).toBe(
      '/listings/proposals?error=CATEGORY_NOT_FOUND',
    );
  });

  it('answers in place from the upload report, so the report stays on screen', async () => {
    expect(await proposeFromUpload(NOT_PROPOSED, form({ ...filled, orgId: ORG }))).toEqual({
      sent: true,
      error: null,
    });
    expect(fake.seller).toHaveBeenCalledWith('/listings/upload');
    fake.post.mockResolvedValueOnce(refused('NOT_A_SELLER'));
    expect(await proposeFromUpload(NOT_PROPOSED, form({ ...filled, orgId: ORG }))).toEqual({
      sent: false,
      error: 'proposal_not_seller',
    });
    expect(await proposeFromUpload(NOT_PROPOSED, form({ brand: 'K', orgId: ORG }))).toEqual({
      sent: false,
      error: 'model',
    });
  });

  it('refuses a business switched meanwhile, and a member, before asking core-api', async () => {
    const other = 'org_ZZZZZZZZZZZZZZZZZZZZZZZZZZ';
    expect(await proposeFromUpload(NOT_PROPOSED, form({ ...filled, orgId: other }))).toEqual({
      sent: false,
      error: 'ORG_CHANGED',
    });
    fake.seller.mockResolvedValueOnce(member);
    expect(await proposeFromUpload(NOT_PROPOSED, form({ ...filled, orgId: ORG }))).toEqual({
      sent: false,
      error: 'owners_only',
    });
    expect(fake.post).not.toHaveBeenCalled();
  });

  it('withdraws an open proposal, in our words when it was decided meanwhile', async () => {
    expect(await redirectOf(withdrawProposal(form({ proposalId: PROPOSAL })))).toBe(
      '/listings/proposals?notice=proposal_withdrawn',
    );
    expect(fake.post).toHaveBeenCalledWith('/v1/orgs/{orgId}/proposals/{id}/withdraw', {
      params: { path: { orgId: ORG, id: PROPOSAL } },
    });
    fake.post.mockResolvedValueOnce(refused('INVALID_TRANSITION'));
    expect(await redirectOf(withdrawProposal(form({ proposalId: PROPOSAL })))).toBe(
      '/listings/proposals?error=proposal_decided',
    );
    fake.post.mockResolvedValueOnce(refused('NOT_FOUND'));
    expect(await redirectOf(withdrawProposal(form({ proposalId: PROPOSAL })))).toBe(
      '/listings/proposals?error=proposal_gone',
    );
    fake.post.mockClear();
    expect(await redirectOf(withdrawProposal(form({ proposalId: 'cpr_1' })))).toBe(
      '/listings/proposals?error=form',
    );
    expect(fake.post).not.toHaveBeenCalled();
  });
});

describe('the product’s photos (operations-gaps.md §3)', () => {
  const photo = (n: number) => `med_${String(n).padStart(26, '0')}`;
  const filled = { brand: 'Kajaria', model: 'Eternity Grey', orgId: ORG };
  const withPhotos = (ids: string[], extra: Record<string, string> = {}) => {
    const data = form({ ...filled, ...extra });
    for (const id of ids) data.append('photoIds', id);
    return data;
  };

  it('reads each uploaded photo once, and leaves out anything that is not one', () => {
    expect(proposalPhotos([photo(1), photo(2), photo(1), 'med_bad', 7, null])).toEqual({
      photoIds: [photo(1), photo(2)],
    });
    expect(proposalPhotos([])).toEqual({ photoIds: [] });
  });

  it('takes up to 8 photos, and asks to wait for one still uploading', () => {
    const eight = Array.from({ length: MAX_PROPOSAL_PHOTOS }, (_, i) => photo(i + 1));
    expect(proposalPhotos(eight)).toEqual({ photoIds: eight });
    expect(proposalPhotos([...eight, photo(9)])).toEqual({ error: 'proposal_photos' });
    expect(proposalPhotos([photo(1)], true)).toEqual({ error: 'photos_uploading' });
  });

  it('sends the photos with the proposal only when there are any', () => {
    const fields = { brand: 'Kajaria', model: 'Eternity Grey' };
    expect(proposalBody(fields, [photo(1)])).toEqual({
      body: {
        title: 'Kajaria Eternity Grey',
        brand: 'Kajaria',
        model: 'Eternity Grey',
        photoIds: [photo(1)],
      },
    });
    expect(proposalBody(fields, [])).toEqual({
      body: { title: 'Kajaria Eternity Grey', brand: 'Kajaria', model: 'Eternity Grey' },
    });
  });

  it('counts each proposal’s photos in words', () => {
    expect(photosText({ photoIds: [] })).toBeNull();
    expect(photosText({ photoIds: [photo(1)] })).toBe('1 photo');
    expect(photosText({ photoIds: [photo(1), photo(2), photo(3)] })).toBe('3 photos');
  });

  it('says the photo refusals in Seller Hub’s words', () => {
    expect(proposalError('PHOTO_NOT_YOURS', 'propose')).toBe('proposal_photo_not_yours');
    expect(proposalError('PROPOSAL_PHOTOS', 'propose')).toBe('proposal_photos');
    expect(errorText('proposal_photo_not_yours')).toMatch(/not one you added for this product/);
    expect(errorText('proposal_photos')).toBe(
      'Too many photos: the form says how many a proposal takes.',
    );
    expect(errorText('photos_uploading')).toMatch(/still uploading/);
  });

  it('proposes with the photos from the page and from the upload report', async () => {
    const to = await redirectOf(proposeProduct(withPhotos([photo(1), photo(2)])));
    expect(to).toBe('/listings/proposals?notice=proposal_sent');
    expect(fake.post).toHaveBeenCalledWith('/v1/orgs/{orgId}/proposals', {
      params: { path: { orgId: ORG } },
      body: {
        title: 'Kajaria Eternity Grey',
        brand: 'Kajaria',
        model: 'Eternity Grey',
        photoIds: [photo(1), photo(2)],
      },
    });
    expect(await proposeFromUpload(NOT_PROPOSED, withPhotos([photo(3)]))).toEqual({
      sent: true,
      error: null,
    });
    expect(fake.post.mock.calls[1]?.[1]).toMatchObject({ body: { photoIds: [photo(3)] } });
  });

  it('asks to wait for an upload, and says core-api’s photo refusals, sending nothing more', async () => {
    expect(await redirectOf(proposeProduct(withPhotos([photo(1)], { photosUploading: '1' })))).toBe(
      '/listings/proposals?error=photos_uploading',
    );
    expect(fake.post).not.toHaveBeenCalled();
    fake.post.mockResolvedValueOnce(refused('PHOTO_NOT_YOURS'));
    expect(await proposeFromUpload(NOT_PROPOSED, withPhotos([photo(1)]))).toEqual({
      sent: false,
      error: 'proposal_photo_not_yours',
    });
    fake.post.mockResolvedValueOnce(refused('PROPOSAL_PHOTOS'));
    expect(await redirectOf(proposeProduct(withPhotos([photo(1)])))).toBe(
      '/listings/proposals?error=proposal_photos',
    );
  });
});

describe('a proposal’s BIS licence (FG-04)', () => {
  const base = { brand: 'UltraTech', model: 'OPC 53' };
  it('sends the number and its last day together, or neither', () => {
    expect(
      proposalBody({ ...base, bisNumber: ' cm/l-7600012345 ', bisValidUntil: '2027-10-12' }),
    ).toMatchObject({ body: { bisNumber: 'CM/L-7600012345', bisValidUntil: '2027-10-12' } });
    expect(
      proposalBody({ ...base, bisNumber: 'R-12345678', bisValidUntil: '2027-10-12' }),
    ).toMatchObject({ body: { bisNumber: 'R-12345678' } });
    expect(proposalBody({ ...base, bisNumber: 'ISI-123', bisValidUntil: '2027-10-12' })).toEqual({
      error: 'bis',
    });
    expect(proposalBody({ ...base, bisNumber: 'CM/L-7600012345', bisValidUntil: '' })).toEqual({
      error: 'bis_date',
    });
    expect(proposalBody({ ...base, bisValidUntil: '2027-10-12' })).toEqual({ error: 'bis' });
    const none = proposalBody(base);
    expect('body' in none && 'bisNumber' in none.body).toBe(false);
    expect(errorText('PROPOSAL_BIS')).toMatch(/BIS mark/);
  });
});
