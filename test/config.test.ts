import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig, normalizeGlpiBaseUrl } from '../src/config.js';

const baseEnv = {
  GLPI_BASE_URL: 'https://glpi.example.internal',
  GLPI_USER_TOKEN: 'glpi-user-token-placeholder',
  JENKINS_BASE_URL: 'https://jenkins.example.internal/',
  JENKINS_USER: 'jdoe',
  JENKINS_API_TOKEN: 'jenkins-api-token-placeholder',
};

describe('config', () => {
  it('fails fast on missing vars without echoing secrets', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    try {
      loadConfig({ GLPI_USER_TOKEN: 'super-secret-token-value' });
    } catch (err) {
      expect(String(err)).not.toContain('super-secret-token-value');
    }
  });

  it('rejects Jenkins email usernames', () => {
    expect(() =>
      loadConfig({ ...baseEnv, JENKINS_USER: 'jdoe@redhat.com' }),
    ).toThrow(/short Jenkins username/);
  });

  it('normalizes GLPI and Jenkins URLs', () => {
    const config = loadConfig(baseEnv);
    expect(config.glpiBaseUrl).toBe('https://glpi.example.internal/apirest.php');
    expect(config.jenkinsBaseUrl).toBe('https://jenkins.example.internal');
    expect(normalizeGlpiBaseUrl('https://glpi.example.internal/apirest.php')).toBe(
      'https://glpi.example.internal/apirest.php',
    );
  });
});
