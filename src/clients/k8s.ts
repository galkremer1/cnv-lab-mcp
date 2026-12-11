import * as k8s from '@kubernetes/client-node';
import yaml from 'js-yaml';

export type ManagedClusterStatus = {
  name: string;
  joined: boolean;
  available: boolean;
  conditions: Array<{ type?: string; status?: string; reason?: string; message?: string }>;
};

function loadConfig(kubeconfig: string): k8s.KubeConfig {
  const kc = new k8s.KubeConfig();
  kc.loadFromString(kubeconfig);
  return kc;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function ensureNamespace(kc: k8s.KubeConfig, name: string): Promise<void> {
  const api = kc.makeApiClient(k8s.CoreV1Api);
  try {
    await api.readNamespace({ name });
  } catch {
    await api.createNamespace({
      body: {
        metadata: { name },
      },
    });
  }
}

export async function applyManifests(kubeconfig: string, manifest: string): Promise<string[]> {
  const kc = loadConfig(kubeconfig);
  const client = k8s.KubernetesObjectApi.makeApiClient(kc);
  const docs = yaml.loadAll(manifest) as Array<k8s.KubernetesObject | null>;
  const applied: string[] = [];
  for (const doc of docs) {
    if (!doc || !doc.kind || !doc.metadata?.name) {
      continue;
    }
    try {
      await client.create(doc);
      applied.push(`created ${doc.kind}/${doc.metadata.name}`);
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 409) {
        await client.patch(doc);
        applied.push(`patched ${doc.kind}/${doc.metadata.name}`);
      } else {
        throw err;
      }
    }
  }
  return applied;
}

type KlusterletDoc = {
  kind?: string;
  spec?: {
    registrationConfiguration?: {
      bootstrapKubeConfigs?: { type?: string; [key: string]: unknown };
      registrationDriver?: { authType?: string; [key: string]: unknown };
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

/**
 * ACM hubs (seen on 5.0.1) emit Klusterlet CRs with empty
 * `bootstrapKubeConfigs: {}` / `registrationDriver: {}`, but the Klusterlet
 * CRD requires `type` and `authType`. Fill the CSR defaults when missing so
 * spoke import applies cleanly.
 */
export function normalizeImportYaml(importYaml: string): string {
  const docs = yaml.loadAll(importYaml) as Array<KlusterletDoc | null>;
  let changed = false;
  for (const doc of docs) {
    if (!doc || doc.kind !== 'Klusterlet') {
      continue;
    }
    const registration = (doc.spec ??= {}).registrationConfiguration ??= {};
    const bootstrap = (registration.bootstrapKubeConfigs ??= {});
    if (!bootstrap.type) {
      bootstrap.type = 'None';
      changed = true;
    }
    const driver = (registration.registrationDriver ??= {});
    if (!driver.authType) {
      driver.authType = 'csr';
      changed = true;
    }
  }
  if (!changed) {
    return importYaml;
  }
  return docs
    .filter((doc): doc is KlusterletDoc => doc != null)
    .map((doc) => yaml.dump(doc, { lineWidth: -1, noRefs: true }))
    .join('---\n');
}

function managedClusterManifest(clusterName: string): string {
  return `apiVersion: cluster.open-cluster-management.io/v1
kind: ManagedCluster
metadata:
  name: ${clusterName}
spec:
  hubAcceptsClient: true
`;
}

function addonConfigManifest(clusterName: string): string {
  return `apiVersion: agent.open-cluster-management.io/v1
kind: KlusterletAddonConfig
metadata:
  name: ${clusterName}
  namespace: ${clusterName}
spec:
  clusterName: ${clusterName}
  clusterNamespace: ${clusterName}
  applicationManager:
    enabled: true
  certPolicyController:
    enabled: true
  iamPolicyController:
    enabled: true
  policyController:
    enabled: true
  searchCollector:
    enabled: true
`;
}

export async function getManagedClusterStatus(
  hubKubeconfig: string,
  clusterName: string,
): Promise<ManagedClusterStatus> {
  const kc = loadConfig(hubKubeconfig);
  const custom = kc.makeApiClient(k8s.CustomObjectsApi);
  const body = (await custom.getClusterCustomObject({
    group: 'cluster.open-cluster-management.io',
    version: 'v1',
    plural: 'managedclusters',
    name: clusterName,
  })) as {
    status?: { conditions?: Array<{ type?: string; status?: string; reason?: string; message?: string }> };
  };
  const conditions = body.status?.conditions ?? [];
  return {
    name: clusterName,
    joined: conditions.some((c) => c.type === 'ManagedClusterJoined' && c.status === 'True'),
    available: conditions.some((c) => c.type === 'ManagedClusterConditionAvailable' && c.status === 'True'),
    conditions,
  };
}

async function waitForImportSecret(
  hubKubeconfig: string,
  clusterName: string,
  timeoutMs: number,
): Promise<{ crdsYaml: string; importYaml: string }> {
  const kc = loadConfig(hubKubeconfig);
  const api = kc.makeApiClient(k8s.CoreV1Api);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const secret = await api.readNamespacedSecret({
        name: `${clusterName}-import`,
        namespace: clusterName,
      });
      const crds = secret.data?.['crds.yaml'];
      const imported = secret.data?.['import.yaml'];
      if (crds && imported) {
        return {
          crdsYaml: Buffer.from(crds, 'base64').toString('utf8'),
          importYaml: Buffer.from(imported, 'base64').toString('utf8'),
        };
      }
    } catch {
      // Secret is created asynchronously after ManagedCluster exists.
    }
    await sleep(3000);
  }
  throw new Error(
    `Timed out waiting for ${clusterName}-import Secret in namespace ${clusterName} on the hub`,
  );
}

export async function importSpokeCluster(options: {
  hubKubeconfig: string;
  spokeKubeconfig: string;
  clusterName: string;
  timeoutMs?: number;
}): Promise<{
  appliedOnHub: string[];
  appliedOnSpoke: string[];
  status: ManagedClusterStatus;
}> {
  const timeoutMs = options.timeoutMs ?? 10 * 60 * 1000;
  const hubKc = loadConfig(options.hubKubeconfig);
  await ensureNamespace(hubKc, options.clusterName);
  const appliedOnHub = [
    ...(await applyManifests(options.hubKubeconfig, managedClusterManifest(options.clusterName))),
    ...(await applyManifests(options.hubKubeconfig, addonConfigManifest(options.clusterName))),
  ];
  const secret = await waitForImportSecret(options.hubKubeconfig, options.clusterName, timeoutMs);
  const importYaml = normalizeImportYaml(secret.importYaml);
  const appliedOnSpoke = [
    ...(await applyManifests(options.spokeKubeconfig, secret.crdsYaml)),
    ...(await applyManifests(options.spokeKubeconfig, importYaml)),
  ];

  const deadline = Date.now() + timeoutMs;
  let status = await getManagedClusterStatus(options.hubKubeconfig, options.clusterName);
  while (Date.now() < deadline && (!status.joined || !status.available)) {
    await sleep(5000);
    status = await getManagedClusterStatus(options.hubKubeconfig, options.clusterName);
  }
  return { appliedOnHub, appliedOnSpoke, status };
}
