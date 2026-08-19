import { redactSecrets } from '../redact.js';

export function jsonResult(data: unknown): {
  content: Array<{ type: 'text'; text: string }>;
} {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
  };
}

export function errorResult(
  err: unknown,
  secrets: readonly string[] = [],
): {
  isError: true;
  content: Array<{ type: 'text'; text: string }>;
} {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: 'text', text: redactSecrets(message, secrets) }],
  };
}
