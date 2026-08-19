import { describe, expect, it } from 'vitest';

import { classifyFetchError, TlsTrustError } from '../src/http.js';
import { redactSecrets } from '../src/redact.js';

describe('redact and TLS classification', () => {
  it('redacts tokens from messages', () => {
    expect(redactSecrets('Authorization: user_token abc123', ['abc123'])).toBe(
      'Authorization: user_token [REDACTED]',
    );
  });

  it('classifies TLS failures distinctly from generic fetch failed', () => {
    const tls = classifyFetchError(new Error('unable to verify the first certificate'));
    expect(tls).toBeInstanceOf(TlsTrustError);
    expect(tls.message).toContain('NODE_EXTRA_CA_CERTS');

    const network = classifyFetchError(new Error('fetch failed'));
    expect(network.name).toBe('NetworkError');
    expect(network.message).toContain('VPN');
  });
});
