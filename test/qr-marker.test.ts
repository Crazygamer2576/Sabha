import { describe, expect, it } from 'vitest';
import {createHash} from 'node:crypto';
import { expectedMarker, isOurMarker } from '../src/ritual/marker';

describe('private QR match', () => {
  it('accepts only the saved original marker without publishing its plaintext in source', () => {
    expect(createHash('sha256').update(expectedMarker).digest('hex'))
      .toBe('cccee3398451382d5f9211d8fb364942545f67e71dab10d463504036eb8943c9');
    expect(isOurMarker(expectedMarker)).toBe(true);
    expect(isOurMarker('SABHA-WAKE-MARKER:v1:changed')).toBe(false);
    expect(isOurMarker(null)).toBe(false);
  });
});
