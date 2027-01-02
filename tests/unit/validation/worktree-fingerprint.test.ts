import { computeWorktreeFingerprint, parsePorcelainZ } from '../../../src/validation/worktree-fingerprint.js';

describe('parsePorcelainZ', () => {
  it('returns sorted unique paths including rename sources and paths with spaces', () => {
    const output = ' M src/b.ts\0?? docs/new file.md\0R  src/new.ts\0src/old.ts\0 M src/b.ts\0';

    expect(parsePorcelainZ(output)).toEqual(['docs/new file.md', 'src/b.ts', 'src/new.ts', 'src/old.ts']);
  });

  it('returns no paths for a clean tree and rejects malformed entries', () => {
    expect(parsePorcelainZ('')).toEqual([]);
    expect(() => parsePorcelainZ('M\0')).toThrow('Unexpected git status entry');
  });
});

describe('computeWorktreeFingerprint', () => {
  const entries = [
    { path: 'src/a.ts', contentHash: 'h1' },
    { path: 'src/b.ts', contentHash: null },
  ];

  it('is stable regardless of entry order', () => {
    expect(computeWorktreeFingerprint('head', entries)).toBe(computeWorktreeFingerprint('head', [...entries].reverse()));
  });

  it('changes when HEAD, file content or deletion state changes', () => {
    const base = computeWorktreeFingerprint('head', entries);

    expect(computeWorktreeFingerprint('other-head', entries)).not.toBe(base);
    expect(computeWorktreeFingerprint('head', [{ path: 'src/a.ts', contentHash: 'h2' }, entries[1]])).not.toBe(base);
    expect(computeWorktreeFingerprint('head', [entries[0], { path: 'src/b.ts', contentHash: 'h3' }])).not.toBe(base);
  });
});
