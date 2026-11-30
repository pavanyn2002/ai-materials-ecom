// The stage template editor with the catalogue's services to pick from (adaptability.md §5.1): the
// public list of active services, once per request; without it the code is typed by hand.
import 'server-only';
import { cache } from 'react';
import type { ItemKind } from '../../../../../lib/customise';
import { coreApi } from '../../../../../lib/server';
import { StageTemplateForm, type ServiceChoice } from './form';

const catalogueServices = cache(async (): Promise<ServiceChoice[]> => {
  try {
    const { data } = await coreApi().GET('/v1/catalogue/services');
    return (data?.services ?? []).map((s) => ({ code: s.code, name: s.name }));
  } catch {
    return [];
  }
});

export async function StageTemplateDraft({
  kind,
  itemKey,
  body,
}: {
  kind: ItemKind;
  itemKey?: string | undefined;
  body?: unknown;
}) {
  return (
    <StageTemplateForm
      kind={kind}
      itemKey={itemKey}
      body={body}
      services={await catalogueServices()}
    />
  );
}
