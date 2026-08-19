import { describe, expect, it } from 'vitest';

import { loadCatalog } from '../src/scenarios/loader.js';
import { applyTemplate, validateCatalog } from '../src/scenarios/types.js';

describe('scenarios catalog', () => {
  it('validates the built-in catalog', () => {
    const catalog = loadCatalog();
    expect(catalog.map((s) => s.id)).toEqual([
      'basic-bm-cnv',
      'acm-hub-and-spoke',
      'sriov-cnv-cluster',
    ]);
    const acm = catalog.find((s) => s.id === 'acm-hub-and-spoke')!;
    expect(acm.clusterRoles.map((r) => r.role)).toEqual(['hub', 'spoke']);
    expect(acm.postSteps).toContain('import_spoke_cluster');
  });

  it('applies version templates and rejects malformed catalogs', () => {
    expect(applyTemplate('deploy-ocp-bare-metal-cluster-with-abi-cnv-{{version}}', { version: '5.0' })).toBe(
      'deploy-ocp-bare-metal-cluster-with-abi-cnv-5.0',
    );
    expect(() => validateCatalog({})).toThrow(/JSON array/);
    expect(() => validateCatalog([{ id: 'x' }])).toThrow(/id\/name\/description/);
  });
});
