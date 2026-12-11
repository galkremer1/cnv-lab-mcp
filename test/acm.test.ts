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

import { applyManifests, normalizeImportYaml } from '../src/clients/k8s.js';
import yaml from 'js-yaml';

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

  it('fills required Klusterlet registration fields when ACM emits empty objects', () => {
    const input = `apiVersion: v1
kind: Namespace
metadata:
  name: open-cluster-management-agent
---
apiVersion: operator.open-cluster-management.io/v1
kind: Klusterlet
metadata:
  name: klusterlet
spec:
  namespace: open-cluster-management-agent
  registrationConfiguration:
    bootstrapKubeConfigs: {}
    registrationDriver: {}
`;
    const normalized = normalizeImportYaml(input);
    const docs = yaml.loadAll(normalized) as Array<Record<string, unknown>>;
    const klusterlet = docs.find((doc) => doc?.kind === 'Klusterlet') as {
      spec: {
        registrationConfiguration: {
          bootstrapKubeConfigs: { type: string };
          registrationDriver: { authType: string };
        };
      };
    };
    expect(klusterlet.spec.registrationConfiguration.bootstrapKubeConfigs.type).toBe('None');
    expect(klusterlet.spec.registrationConfiguration.registrationDriver.authType).toBe('csr');
    expect(docs.some((doc) => doc?.kind === 'Namespace')).toBe(true);
  });

  it('leaves Klusterlet registration fields unchanged when already set', () => {
    const input = `apiVersion: operator.open-cluster-management.io/v1
kind: Klusterlet
metadata:
  name: klusterlet
spec:
  registrationConfiguration:
    bootstrapKubeConfigs:
      type: LocalSecrets
    registrationDriver:
      authType: awsirsa
`;
    expect(normalizeImportYaml(input)).toBe(input);
  });
});
