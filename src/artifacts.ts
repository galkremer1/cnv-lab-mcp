import JSZip from 'jszip';

export type ZipEntryMap = Map<string, Buffer>;

const SENSITIVE_SUFFIXES = ['/auth/kubeconfig', '/auth/kubeadmin-password', 'auth/kubeconfig', 'auth/kubeadmin-password'];
const INFO_SUFFIXES = [
  '/deploydata.json',
  'deploydata.json',
  '/metadata.json',
  'metadata.json',
  '/install-config.backup.yaml',
  'install-config.backup.yaml',
];

function normalizeName(name: string): string {
  return name.replace(/\\/g, '/');
}

function endsWithAny(name: string, suffixes: string[]): boolean {
  const normalized = normalizeName(name);
  return suffixes.some((suffix) => normalized === suffix || normalized.endsWith(suffix.startsWith('/') ? suffix : `/${suffix}`) || normalized.endsWith(suffix));
}

export async function readZipEntries(
  zipBuffer: Buffer,
  predicate: (name: string) => boolean,
): Promise<ZipEntryMap> {
  const zip = await JSZip.loadAsync(zipBuffer);
  const entries: ZipEntryMap = new Map();
  for (const [name, file] of Object.entries(zip.files)) {
    if (file.dir || !predicate(name)) {
      continue;
    }
    const content = await file.async('nodebuffer');
    entries.set(normalizeName(name), content);
  }
  return entries;
}

export function isSensitiveZipEntry(name: string): boolean {
  return endsWithAny(name, SENSITIVE_SUFFIXES);
}

export function isClusterInfoZipEntry(name: string): boolean {
  return endsWithAny(name, INFO_SUFFIXES) && !isSensitiveZipEntry(name);
}

export async function readClusterInfoEntries(zipBuffer: Buffer): Promise<ZipEntryMap> {
  return readZipEntries(zipBuffer, isClusterInfoZipEntry);
}

export async function readKubeconfigEntries(zipBuffer: Buffer): Promise<ZipEntryMap> {
  return readZipEntries(zipBuffer, isSensitiveZipEntry);
}

export function findEntry(entries: ZipEntryMap, suffix: string): Buffer | undefined {
  const needle = suffix.replace(/\\/g, '/');
  for (const [name, content] of entries) {
    if (name.endsWith(needle) || name.endsWith(`/${needle}`)) {
      return content;
    }
  }
  return undefined;
}

export function findDataZipArtifact(
  artifacts: Array<{ fileName: string; relativePath: string }>,
): { fileName: string; relativePath: string } | undefined {
  return artifacts.find(
    (artifact) =>
      artifact.fileName.endsWith('-data.zip') || artifact.relativePath.endsWith('-data.zip'),
  );
}

export type ClusterInfo = {
  clusterName?: string;
  clusterId?: string;
  infraId?: string;
  owner?: string;
  deployOcp?: boolean;
  deployCnv?: boolean;
  deployAcm?: boolean;
  deployOcs?: boolean;
  cnvVersion?: string;
  cnvSource?: string;
  ipStack?: string;
  networkType?: string;
  consoleUrl?: string;
  apiUrl?: string;
  baseDomain?: string;
  deployParams?: unknown;
};

function parseBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    if (value.toLowerCase() === 'true') {
      return true;
    }
    if (value.toLowerCase() === 'false') {
      return false;
    }
  }
  return undefined;
}

export function parseClusterInfo(entries: ZipEntryMap): ClusterInfo {
  const info: ClusterInfo = {};
  const deploydataRaw = findEntry(entries, 'deploydata.json');
  if (deploydataRaw) {
    const deploydata = JSON.parse(deploydataRaw.toString('utf8')) as Record<string, unknown>;
    info.clusterName = String(deploydata.cluster_name ?? '');
    info.infraId = String(deploydata.clusterID ?? '');
    info.owner = String(deploydata.owner ?? deploydata.build_user_id ?? '');
    info.deployOcp = parseBoolean(deploydata.deploy_ocp);
    info.deployCnv = parseBoolean(deploydata.deploy_cnv);
    info.deployAcm = parseBoolean(deploydata.deploy_acm);
    info.deployOcs = parseBoolean(deploydata.deploy_ocs);
    info.cnvVersion = deploydata.cnv_version ? String(deploydata.cnv_version) : undefined;
    info.cnvSource = deploydata.cnv_source ? String(deploydata.cnv_source) : undefined;
    info.ipStack = deploydata.ip_stack ? String(deploydata.ip_stack) : undefined;
    info.networkType = deploydata.network_type ? String(deploydata.network_type) : undefined;
    if (typeof deploydata.deploy_params === 'string') {
      try {
        info.deployParams = JSON.parse(deploydata.deploy_params);
      } catch {
        info.deployParams = deploydata.deploy_params;
      }
    } else {
      info.deployParams = deploydata.deploy_params;
    }
  }

  const metadataRaw = findEntry(entries, 'metadata.json');
  if (metadataRaw) {
    const metadata = JSON.parse(metadataRaw.toString('utf8')) as Record<string, unknown>;
    info.clusterName = info.clusterName || String(metadata.clusterName ?? '');
    info.clusterId = metadata.clusterID ? String(metadata.clusterID) : undefined;
    info.infraId = info.infraId || (metadata.infraID ? String(metadata.infraID) : undefined);
  }

  const installConfigRaw = findEntry(entries, 'install-config.backup.yaml');
  if (installConfigRaw) {
    const yamlText = installConfigRaw.toString('utf8');
    const domainMatch = yamlText.match(/^baseDomain:\s*(\S+)/m);
    if (domainMatch) {
      info.baseDomain = domainMatch[1];
    }
    const nameMatch = yamlText.match(/^metadata:\s*\n(?:[ \t]+.*\n)*?[ \t]+name:\s*(\S+)/m);
    if (nameMatch && !info.clusterName) {
      info.clusterName = nameMatch[1];
    }
  }

  if (info.clusterName && info.baseDomain) {
    info.consoleUrl = `https://console-openshift-console.apps.${info.clusterName}.${info.baseDomain}`;
    info.apiUrl = `https://api.${info.clusterName}.${info.baseDomain}:6443`;
  }

  return info;
}

export type ClusterCredentials = {
  kubeconfig: string;
  kubeadminPassword?: string;
};

export function parseClusterCredentials(entries: ZipEntryMap): ClusterCredentials {
  const kubeconfig = findEntry(entries, 'auth/kubeconfig');
  if (!kubeconfig) {
    throw new Error('Zip archive did not contain **/auth/kubeconfig');
  }
  const password = findEntry(entries, 'auth/kubeadmin-password');
  return {
    kubeconfig: kubeconfig.toString('utf8'),
    kubeadminPassword: password?.toString('utf8').trim(),
  };
}
