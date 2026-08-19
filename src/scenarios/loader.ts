import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateCatalog, type Scenario } from './types.js';

export function loadCatalog(catalogPath?: string): Scenario[] {
  const resolved =
    catalogPath ?? join(dirname(fileURLToPath(import.meta.url)), 'catalog.json');
  const parsed = JSON.parse(readFileSync(resolved, 'utf8')) as unknown;
  return validateCatalog(parsed);
}

export function getScenario(id: string, catalog = loadCatalog()): Scenario {
  const scenario = catalog.find((entry) => entry.id === id);
  if (!scenario) {
    throw new Error(`Unknown scenario: ${id}. Call list_scenarios to see available ids.`);
  }
  return scenario;
}
