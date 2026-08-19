export type ScenarioRole = {
  role: string;
  requirements?: {
    tags?: string[];
    text?: string;
    min_nodes?: number;
    sriov?: boolean;
    gpu?: boolean;
  };
  durationMinutesDefault: number;
  jenkinsJob: string;
  jenkinsParameters: Record<string, string | boolean | number>;
};

export type Scenario = {
  id: string;
  name: string;
  description: string;
  clusterRoles: ScenarioRole[];
  postSteps?: string[];
  overridable: string[];
};

export function validateCatalog(catalog: unknown): Scenario[] {
  if (!Array.isArray(catalog)) {
    throw new Error('Scenario catalog must be a JSON array');
  }
  return catalog.map((entry, index) => {
    const row = entry as Partial<Scenario>;
    if (!row.id || !row.name || !row.description) {
      throw new Error(`Scenario catalog entry ${index} is missing id/name/description`);
    }
    if (!Array.isArray(row.clusterRoles) || row.clusterRoles.length === 0) {
      throw new Error(`Scenario ${row.id} must declare at least one clusterRole`);
    }
    for (const role of row.clusterRoles) {
      if (!role.role || !role.jenkinsJob || !role.durationMinutesDefault) {
        throw new Error(`Scenario ${row.id} has an incomplete clusterRole`);
      }
    }
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      clusterRoles: row.clusterRoles,
      postSteps: row.postSteps ?? [],
      overridable: row.overridable ?? [],
    };
  });
}

export function applyTemplate(value: string, vars: Record<string, string>): string {
  return value.replace(/\{\{(\w+)\}\}/g, (_, key: string) => vars[key] ?? `{{${key}}}`);
}
