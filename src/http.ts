import { redactSecrets } from './redact.js';

export class NetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NetworkError';
  }
}

export class TlsTrustError extends NetworkError {
  constructor(message: string) {
    super(message);
    this.name = 'TlsTrustError';
  }
}

function errorText(err: unknown): string {
  if (!(err instanceof Error)) {
    return String(err);
  }
  const cause = (err as Error & { cause?: unknown }).cause;
  const causeText = cause instanceof Error ? cause.message : cause ? String(cause) : '';
  const errCode = (err as unknown as { code?: unknown }).code;
  const code = typeof errCode === 'string' ? errCode : '';
  const causeCodeValue = (cause as { code?: unknown } | undefined)?.code;
  const causeCode = typeof causeCodeValue === 'string' ? causeCodeValue : '';
  return `${err.message} ${causeText} ${code} ${causeCode}`;
}

export function classifyFetchError(err: unknown, secrets: readonly string[] = []): Error {
  const combined = errorText(err).toLowerCase();
  const original = redactSecrets(err instanceof Error ? err.message : String(err), secrets);

  const tlsHints = [
    'unable to verify',
    'self-signed',
    'cert',
    'certificate',
    'ssl',
    'tls',
    'untrusted',
    'unable to get local issuer',
    'err_tls',
    'depth_zero',
  ];
  if (tlsHints.some((hint) => combined.includes(hint))) {
    return new TlsTrustError(
      `TLS certificate verification failed. Node's fetch does not use the OS/keychain trust store. Set NODE_EXTRA_CA_CERTS to your internal CA bundle and restart the MCP server. Original: ${original}`,
    );
  }

  if (
    combined.includes('fetch failed') ||
    combined.includes('enotfound') ||
    combined.includes('econnrefused') ||
    combined.includes('econnreset') ||
    combined.includes('etimedout') ||
    combined.includes('network')
  ) {
    return new NetworkError(
      `Network request failed (${original}). If this is an internal host, check VPN reachability and TLS trust (NODE_EXTRA_CA_CERTS).`,
    );
  }

  return err instanceof Error ? err : new Error(original);
}

export async function safeFetch(
  url: string,
  init: RequestInit,
  secrets: readonly string[] = [],
): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    throw classifyFetchError(err, secrets);
  }
}
