import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { parseZipBuffer } from '../lib/coding/zipReader';

describe('ZIP handoff path filtering', () => {
  it('filters whole directory names and case-insensitive lockfile basenames', () => {
    const keep = ['src/rebuild/index.ts', 'src/notdist/index.ts', 'src/ok.ts'];
    const ignore = ['src/build/index.ts', 'src/dist/index.ts', 'Cargo.lock', 'rust/Cargo.lock',
      'src/BUILD/bundle.js', 'nested/node_modules/module.js', 'other/CARGO.LOCK'];
    const entries = [...keep, ...ignore].map(path => [path, strToU8('export const sample = 42;')]);
    const result = parseZipBuffer(zipSync(Object.fromEntries(entries)), 'claude', 1000);

    expect(result.artifacts.map(file => file.path).sort()).toEqual([...keep].sort());
    expect(result.skipped.ignored).toBe(ignore.length);
  });
});
