const SENSITIVE_HEADER_NAMES = ['authorization', 'app-token', 'session-token', 'jenkins-crumb'];

export function redactSecrets(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (!secret) {
      continue;
    }
    out = out.split(secret).join('[REDACTED]');
  }
  return out;
}

export function collectSecrets(values: Array<string | undefined>): string[] {
  return values.filter((value): value is string => Boolean(value && value.length > 0));
}

export function redactHeaders(
  headers: Record<string, string>,
  secrets: readonly string[],
): Record<string, string> {
  const redacted: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (SENSITIVE_HEADER_NAMES.includes(key.toLowerCase())) {
      redacted[key] = '[REDACTED]';
    } else {
      redacted[key] = redactSecrets(value, secrets);
    }
  }
  return redacted;
}
