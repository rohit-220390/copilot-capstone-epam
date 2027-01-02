import { canonicalDigest, canonicalJson, sha256Hex } from '../../../../src/evals/util/canonical.js';

describe('canonicalJson', () => {
  it('sorts object keys recursively and keeps array order', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, 1], c: null } })).toBe('{"a":{"c":null,"d":[2,1]},"b":1}');
  });

  it('omits undefined properties so optional fields do not change digests', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe(canonicalJson({ a: 1 }));
  });
});

describe('canonicalDigest', () => {
  it('is independent of key insertion order and sensitive to values', () => {
    expect(canonicalDigest({ x: 1, y: 2 })).toBe(canonicalDigest({ y: 2, x: 1 }));
    expect(canonicalDigest({ x: 1, y: 2 })).not.toBe(canonicalDigest({ x: 1, y: 3 }));
  });

  it('produces a lowercase SHA-256 hex digest', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
