// The proof-photo picker as the server renders it, and its own words for the codes it can meet.
// Picking and uploading run in the browser (Playwright); the upload itself is tested in
// uploads.test.ts.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PhotoPicker, photoErrorText, tooManyText } from '../src/components/photo-picker';

describe('PhotoPicker', () => {
  it('labels its file input with the legend and takes photos only', () => {
    const html = renderToStaticMarkup(<PhotoPicker label="Proof of delivery" max={3} />);
    expect(html).toMatch(/^<fieldset data-ds="(true)?"/);
    const legendId = /<legend id="([^"]+)"[^>]*>Proof of delivery<\/legend>/.exec(html)?.[1];
    expect(legendId).toBeTruthy();
    expect(html).toContain(`aria-labelledby="${legendId}"`);
    expect(html).toContain('type="file"');
    expect(html).toContain('accept="image/jpeg,image/png,image/webp,image/heic"');
    expect(html).toContain('multiple=""');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('0 of up to 3 uploaded');
    // Nothing picked yet: no ids to submit and no notice.
    expect(html).not.toContain('type="hidden"');
    expect(html).not.toContain('role="alert"');
  });

  it('describes the file input with its hint, for a product’s photos', () => {
    const html = renderToStaticMarkup(
      <PhotoPicker
        label="Photos of the product"
        max={8}
        kind="product"
        hint="Only you see them."
      />,
    );
    const hintId = /<small id="([^"]+)"[^>]*>Only you see them\.<\/small>/.exec(html)?.[1];
    expect(hintId).toBeTruthy();
    expect(html).toContain(`aria-describedby="${hintId}"`);
    expect(html).toContain('0 of up to 8 uploaded');
    // Nothing is uploading yet, so the form does not ask the action to wait.
    expect(html).not.toContain('photosUploading');
  });

  it('takes one file at a time when only one photo is allowed', () => {
    const html = renderToStaticMarkup(<PhotoPicker label="Photo" max={1} name="proofIds" />);
    expect(html).not.toContain('multiple');
    expect(html).toContain('0 of up to 1 uploaded');
  });
});

describe('the picker’s words', () => {
  it('says what to pick for a photo of the wrong type or size', () => {
    for (const code of ['photo_type', 'MEDIA_TOO_LARGE', 'UNSUPPORTED_MEDIA_TYPE']) {
      expect(photoErrorText(code)).toBe('Use a JPEG, PNG, WebP or HEIC photo of up to 15 MB.');
    }
  });

  it('names a role that cannot upload, a spent allowance and an ended session', () => {
    expect(photoErrorText('MEDIA_UPLOADER_NOT_ALLOWED')).toMatch(/Ask an owner/);
    expect(photoErrorText('FORBIDDEN')).toMatch(/Ask an owner/);
    expect(photoErrorText('MEDIA_QUOTA_EXCEEDED')).toMatch(/tomorrow/);
    expect(photoErrorText('UNAUTHENTICATED')).toMatch(/Sign in again/);
  });

  it('treats any other code as a failed upload', () => {
    expect(photoErrorText('upload_failed')).toBe('The photo did not upload. Try again.');
    expect(photoErrorText('SOMETHING_NEW')).toBe('The photo did not upload. Try again.');
  });

  it('says how many photos were left out past the limit', () => {
    expect(tooManyText(3, 2)).toBe('You can add up to 3 photos; 2 not added.');
    expect(tooManyText(1, 1)).toBe('You can add up to 1 photo; 1 not added.');
  });
});
