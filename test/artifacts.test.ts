import { createRequire } from 'node:module';

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

import {
  isClusterInfoZipEntry,
  isSensitiveZipEntry,
  parseClusterCredentials,
  parseClusterInfo,
  readClusterInfoEntries,
  readKubeconfigEntries,
} from '../src/artifacts.js';

const require = createRequire(import.meta.url);

async function fixtureZip(): Promise<Buffer> {
  const zip = new JSZip();
  const root = 'home/cnv-qe-jenkins/abi.cnv-qe.rhood.us/bm18b-tlv2';
  zip.file(
    `${root}/deploydata.json`,
    JSON.stringify({
      owner: 'gkremer',
      cluster_name: 'bm18b-tlv2',
      clusterID: 'bm18b-tlv2-h44td',
      deploy_ocp: 'true',
      deploy_cnv: 'true',
      deploy_acm: 'false',
      deploy_ocs: 'true',
      cnv_version: '5.0.0',
      cnv_source: 'candidate-stage',
      ip_stack: 'dual',
      network_type: 'OVNKubernetes',
    }),
  );
  zip.file(
    `${root}/metadata.json`,
    JSON.stringify({
      clusterName: 'bm18b-tlv2',
      clusterID: '469411d1-1344-4764-936b-67bb58c9ae3b',
      infraID: 'bm18b-tlv2-h44td',
    }),
  );
  zip.file(`${root}/install-config.backup.yaml`, 'baseDomain: abi.cnv-qe.rhood.us\nmetadata:\n  name: bm18b-tlv2\n');
  zip.file(
    `${root}/auth/kubeconfig`,
    'apiVersion: v1\nkind: Config\nclusters:\n- cluster:\n    server: https://api.fixture.example:6443\n  name: fixture\n',
  );
  zip.file(`${root}/auth/kubeadmin-password`, 'PLACEHOLDER_KUBEADMIN_PASSWORD');
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('artifacts', () => {
  it('parses nested zip layout and derives console/API URLs without reading auth files', async () => {
    const buffer = await fixtureZip();
    const infoEntries = await readClusterInfoEntries(buffer);
    for (const name of infoEntries.keys()) {
      expect(isSensitiveZipEntry(name)).toBe(false);
      expect(isClusterInfoZipEntry(name)).toBe(true);
    }
    const info = parseClusterInfo(infoEntries);
    expect(info.clusterName).toBe('bm18b-tlv2');
    expect(info.infraId).toBe('bm18b-tlv2-h44td');
    expect(info.deployCnv).toBe(true);
    expect(info.deployAcm).toBe(false);
    expect(info.cnvVersion).toBe('5.0.0');
    expect(info.consoleUrl).toBe(
      'https://console-openshift-console.apps.bm18b-tlv2.abi.cnv-qe.rhood.us',
    );
    expect(info.apiUrl).toBe('https://api.bm18b-tlv2.abi.cnv-qe.rhood.us:6443');
  });

  it('glob-matches nested kubeconfig entries', async () => {
    const buffer = await fixtureZip();
    const creds = parseClusterCredentials(await readKubeconfigEntries(buffer));
    expect(creds.kubeconfig).toContain('https://api.fixture.example:6443');
    expect(creds.kubeadminPassword).toBe('PLACEHOLDER_KUBEADMIN_PASSWORD');
  });

  it('does not import node:fs in the artifacts module', () => {
    const artifactsPath = require.resolve('../src/artifacts.ts');
    const source = require('node:fs').readFileSync(artifactsPath, 'utf8') as string;
    expect(source).not.toMatch(/from ['"]node:fs['"]/);
    expect(source).not.toMatch(/writeFile/);
  });
});
