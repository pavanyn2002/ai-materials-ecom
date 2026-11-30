// A category's installation (docs/design/installation.md Q1): the nearest category naming one
// decides, and only active quick-job packages are offered.
import { describe, expect, it } from 'vitest';
import { installationOf, quickJobPackages } from '../src/lib/installation';

const PKG = `pkg_${'1'.repeat(26)}`;
const tree = [
  { id: 'cat_floor', parentId: null, installationPackageId: PKG },
  { id: 'cat_tiles', parentId: 'cat_floor', installationPackageId: null },
  { id: 'cat_vitrified', parentId: 'cat_tiles', installationPackageId: null },
  { id: 'cat_paint', parentId: null, installationPackageId: null },
];

describe('installationOf', () => {
  it('finds the nearest category naming a package, or none', () => {
    expect(installationOf(tree, 'cat_vitrified')).toEqual({ packageId: PKG, fromId: 'cat_floor' });
    expect(installationOf(tree, 'cat_floor')).toEqual({ packageId: PKG, fromId: 'cat_floor' });
    expect(installationOf(tree, 'cat_paint')).toBeNull();
    expect(installationOf(tree, 'cat_unknown')).toBeNull();
  });
});

describe('quickJobPackages', () => {
  it('offers active packages with a job length, by name', () => {
    expect(
      quickJobPackages([
        { id: 'pkg_b', name: 'Wall tiling', unit: 'sqft', status: 'active', jobMinutes: 240 },
        { id: 'pkg_a', name: 'Floor tiling', unit: 'sqft', status: 'active', jobMinutes: 240 },
        { id: 'pkg_c', name: 'Kitchen', unit: 'nos', status: 'active', jobMinutes: null },
        { id: 'pkg_d', name: 'Old', unit: 'sqft', status: 'archived', jobMinutes: 120 },
      ]),
    ).toEqual([
      { id: 'pkg_a', name: 'Floor tiling', unit: 'sqft' },
      { id: 'pkg_b', name: 'Wall tiling', unit: 'sqft' },
    ]);
  });
});
