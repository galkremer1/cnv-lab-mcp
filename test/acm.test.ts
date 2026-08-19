import { describe, expect, it, vi } from 'vitest';

vi.mock('@kubernetes/client-node', () => {
  class KubeConfig {
    loadFromString() {}
    makeApiClient() {
      return {};
    }
  }
  return {
    KubeConfig,
    CoreV1Api: class {},
    CustomObjectsApi: class {},
    KubernetesObjectApi: { makeApiClient: () => ({ create: async () => ({}), patch: async () => ({}) }) },
  };
});

import { applyManifests } from '../src/clients/k8s.js';

describe('acm import helpers', () => {
  it('applies multi-doc YAML manifests via the k8s object API', async () => {
    const applied = await applyManifests(
      'apiVersion: v1\nkind: Config\nclusters: []\n',
      `apiVersion: v1
kind: ConfigMap
metadata:
  name: demo
  namespace: default
data:
  k: v
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: demo-2
  namespace: default
`,
    );
    expect(applied.join(' ')).toContain('ConfigMap/demo');
    expect(applied.join(' ')).toContain('ConfigMap/demo-2');
  });
});
