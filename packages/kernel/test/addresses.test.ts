// Public addresses and URLs (seller-api.md W1, adaptability.md §8): the checks the sellers'
// webhooks and provider adapters with an endpoint setting share. core-api's sellerapi-rules tests
// cover the address ranges in full.
import { describe, expect, it } from 'vitest';
import { isPublicAddress, publicUrlProblem } from '../src/addresses';

describe('public addresses', () => {
  it('knows public unicast from private, local and mapped forms', () => {
    for (const ip of ['93.184.216.34', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
      expect(isPublicAddress(ip), ip).toBe(true);
    }
    for (const ip of ['10.0.0.1', '169.254.169.254', '::1', '[::1]', '::ffff:7f00:1', 'x']) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
  });
});

describe('public https URLs', () => {
  it('takes https to a public host, and names what is wrong with the rest', () => {
    expect(publicUrlProblem(new URL('https://gsp.example.in/eivital'))).toBeNull();
    expect(publicUrlProblem(new URL('https://93.184.216.34/'))).toBeNull();
    const refusals: [string, string][] = [
      ['http://gsp.example.in/', 'not_https'],
      ['https://u:p@gsp.example.in/', 'credentials'],
      ['https://localhost/', 'local_host'],
      ['https://metadata.internal/', 'local_host'],
      ['https://intranet/', 'local_host'],
      ['https://169.254.169.254/latest/meta-data', 'private_address'],
      ['https://[::ffff:127.0.0.1]/', 'private_address'],
    ];
    for (const [url, problem] of refusals) {
      expect(publicUrlProblem(new URL(url)), url).toBe(problem);
    }
  });
});
