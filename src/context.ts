import type { AppConfig } from './config.js';
import { configSecrets } from './config.js';
import { GlpiClient } from './clients/glpi.js';
import { JenkinsClient } from './clients/jenkins.js';

export type ToolContext = {
  config: AppConfig;
  glpi: GlpiClient;
  jenkins: JenkinsClient;
  secrets: string[];
};

export function createContext(config: AppConfig): ToolContext {
  return {
    config,
    glpi: new GlpiClient(config),
    jenkins: new JenkinsClient(config),
    secrets: configSecrets(config),
  };
}
