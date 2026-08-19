import { describe, expect, it } from 'vitest';

import { JenkinsClient, secondsUntil } from '../src/clients/jenkins.js';
import type { AppConfig } from '../src/config.js';

const config: AppConfig = {
  glpiBaseUrl: 'https://glpi.example.internal/apirest.php',
  glpiUserToken: 'glpi-user-token-placeholder',
  jenkinsBaseUrl: 'https://jenkins.example.internal',
  jenkinsUser: 'jdoe',
  jenkinsApiToken: 'jenkins-api-token-placeholder',
};

describe('JenkinsClient', () => {
  it('passes delay=NNNsec when scheduling a future build', async () => {
    const urls: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      urls.push(url);
      if (url.includes('/crumbIssuer/')) {
        return new Response(
          JSON.stringify({ crumb: 'crumb-value', crumbRequestField: 'Jenkins-Crumb' }),
          { status: 200 },
        );
      }
      if (url.includes('/buildWithParameters')) {
        expect(init?.method).toBe('POST');
        return new Response(null, {
          status: 201,
          headers: { Location: 'https://jenkins.example.internal/queue/item/42/' },
        });
      }
      return new Response('nope', { status: 404 });
    }) as typeof fetch;

    try {
      const client = new JenkinsClient(config);
      const result = await client.triggerJob(
        'deploy-ocp-bare-metal-cluster-with-abi-cnv-5.0',
        { CLUSTER_NAME: 'bm18b-tlv2', DEPLOY_CNV: true },
        3600,
      );
      expect(result.queueId).toBe(42);
      expect(urls.some((url) => url.includes('delay=3600sec'))).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('computes delay as zero when start_at is in the past', () => {
    expect(secondsUntil(new Date(Date.now() - 60_000))).toBe(0);
  });
});
