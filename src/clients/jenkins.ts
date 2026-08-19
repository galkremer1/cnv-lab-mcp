import type { AppConfig } from '../config.js';
import { configSecrets } from '../config.js';
import { safeFetch } from '../http.js';
import { redactSecrets } from '../redact.js';

export type JenkinsBuild = {
  number: number;
  building: boolean;
  result: string | null;
  url: string;
  timestamp?: number;
  duration?: number;
  parameters?: Record<string, string | boolean | number>;
};

export type JenkinsQueueItem = {
  id: number;
  why?: string;
  cancelled?: boolean;
  executable?: { number: number; url: string };
};

export type JenkinsArtifact = {
  fileName: string;
  relativePath: string;
};

function encodeJobPath(jobName: string): string {
  return jobName
    .split('/')
    .filter(Boolean)
    .map((part) => `job/${encodeURIComponent(part)}`)
    .join('/');
}

function parseParameters(actions: unknown[]): Record<string, string | boolean | number> {
  const parameters: Record<string, string | boolean | number> = {};
  for (const action of actions) {
    if (!action || typeof action !== 'object') {
      continue;
    }
    const params = (action as { parameters?: unknown[] }).parameters;
    if (!Array.isArray(params)) {
      continue;
    }
    for (const param of params) {
      if (!param || typeof param !== 'object') {
        continue;
      }
      const name = (param as { name?: string }).name;
      const value = (param as { value?: unknown }).value;
      if (!name || value === undefined) {
        continue;
      }
      if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') {
        parameters[name] = value;
      }
    }
  }
  return parameters;
}

export class JenkinsClient {
  private crumb:
    | { field: string; value: string; cookie?: string }
    | undefined;

  constructor(private readonly config: AppConfig) {}

  private secrets(): string[] {
    return configSecrets(this.config);
  }

  private authHeader(): string {
    const token = Buffer.from(`${this.config.jenkinsUser}:${this.config.jenkinsApiToken}`).toString(
      'base64',
    );
    return `Basic ${token}`;
  }

  private async request(
    path: string,
    init: RequestInit = {},
    options: { binary?: boolean } = {},
  ): Promise<{ response: Response; body: unknown }> {
    const url = `${this.config.jenkinsBaseUrl}${path.startsWith('/') ? path : `/${path}`}`;
    const headers: Record<string, string> = {
      Authorization: this.authHeader(),
      Accept: 'application/json',
      ...(init.headers as Record<string, string> | undefined),
    };
    if (this.crumb) {
      headers[this.crumb.field] = this.crumb.value;
      if (this.crumb.cookie) {
        headers.Cookie = this.crumb.cookie;
      }
    }
    const response = await safeFetch(url, { ...init, headers }, this.secrets());
    if (!response.ok) {
      const text = await response.text();
      throw new Error(
        redactSecrets(
          `Jenkins ${init.method ?? 'GET'} ${path} failed: HTTP ${response.status} ${text.slice(0, 500)}`,
          this.secrets(),
        ),
      );
    }
    if (options.binary) {
      const buffer = Buffer.from(await response.arrayBuffer());
      return { response, body: buffer };
    }
    const text = await response.text();
    return { response, body: text ? JSON.parse(text) : null };
  }

  async getCrumb(): Promise<void> {
    if (this.crumb) {
      return;
    }
    const { response, body } = await this.request('/crumbIssuer/api/json');
    const record = body as { crumb?: string; crumbRequestField?: string };
    if (!record.crumb || !record.crumbRequestField) {
      throw new Error('Jenkins crumb issuer did not return crumb/crumbRequestField');
    }
    this.crumb = {
      field: record.crumbRequestField,
      value: record.crumb,
      cookie: response.headers.get('set-cookie') ?? undefined,
    };
  }

  async triggerJob(
    jobName: string,
    parameters: Record<string, string | boolean | number> = {},
    delaySeconds?: number,
  ): Promise<{ queueUrl?: string; queueId?: number }> {
    await this.getCrumb();
    const encoded = new URLSearchParams();
    for (const [key, value] of Object.entries(parameters)) {
      encoded.set(key, String(value));
    }
    const delayQuery =
      typeof delaySeconds === 'number' && delaySeconds > 0 ? `?delay=${Math.floor(delaySeconds)}sec` : '';
    const jobPath = encodeJobPath(jobName);
    const { response } = await this.request(`${jobPath}/buildWithParameters${delayQuery}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: encoded.toString(),
    });
    const queueUrl = response.headers.get('location') ?? undefined;
    const queueIdMatch = queueUrl?.match(/queue\/item\/(\d+)/);
    return { queueUrl, queueId: queueIdMatch ? Number(queueIdMatch[1]) : undefined };
  }

  async getQueueItem(queueId: number): Promise<JenkinsQueueItem> {
    const { body } = await this.request(`/queue/item/${queueId}/api/json`);
    const record = body as JenkinsQueueItem;
    return {
      id: Number(record.id ?? queueId),
      why: record.why,
      cancelled: record.cancelled,
      executable: record.executable,
    };
  }

  async getBuild(jobName: string, buildNumber: number): Promise<JenkinsBuild> {
    const tree =
      'number,building,result,url,timestamp,duration,actions[parameters[name,value]]';
    const { body } = await this.request(
      `${encodeJobPath(jobName)}/${buildNumber}/api/json?tree=${encodeURIComponent(tree)}`,
    );
    const record = body as JenkinsBuild & { actions?: unknown[] };
    return {
      number: record.number,
      building: record.building,
      result: record.result,
      url: record.url,
      timestamp: record.timestamp,
      duration: record.duration,
      parameters: parseParameters(record.actions ?? []),
    };
  }

  async getConsoleTail(jobName: string, buildNumber: number, start = -8000): Promise<string> {
    const url = `${this.config.jenkinsBaseUrl}/${encodeJobPath(jobName)}/${buildNumber}/logText/progressiveText?start=${start}`;
    const response = await safeFetch(
      url,
      { headers: { Authorization: this.authHeader() } },
      this.secrets(),
    );
    const text = await response.text();
    if (!response.ok) {
      throw new Error(
        redactSecrets(`Jenkins console log failed: HTTP ${response.status} ${text.slice(0, 200)}`, this.secrets()),
      );
    }
    return text;
  }

  async stopBuild(jobName: string, buildNumber: number): Promise<void> {
    await this.getCrumb();
    await this.request(`${encodeJobPath(jobName)}/${buildNumber}/stop`, { method: 'POST' });
  }

  async listBuilds(jobName: string, limit = 30): Promise<JenkinsBuild[]> {
    const tree = `builds[number,building,result,url,timestamp,duration,actions[parameters[name,value]]]{0,${limit}}`;
    const { body } = await this.request(
      `${encodeJobPath(jobName)}/api/json?tree=${encodeURIComponent(tree)}`,
    );
    const builds = ((body as { builds?: unknown[] }).builds ?? []) as Array<
      JenkinsBuild & { actions?: unknown[] }
    >;
    return builds.map((build) => ({
      number: build.number,
      building: build.building,
      result: build.result,
      url: build.url,
      timestamp: build.timestamp,
      duration: build.duration,
      parameters: parseParameters(build.actions ?? []),
    }));
  }

  async findBuildForCluster(jobName: string, clusterName: string): Promise<JenkinsBuild> {
    const builds = await this.listBuilds(jobName, 50);
    const matches = builds.filter(
      (build) => String(build.parameters?.CLUSTER_NAME ?? '') === clusterName,
    );
    if (matches.length === 0) {
      throw new Error(`No recent builds of ${jobName} found with CLUSTER_NAME=${clusterName}`);
    }
    return matches[0];
  }

  async listArtifacts(jobName: string, buildNumber: number): Promise<JenkinsArtifact[]> {
    const { body } = await this.request(
      `${encodeJobPath(jobName)}/${buildNumber}/api/json?tree=${encodeURIComponent('artifacts[fileName,relativePath]')}`,
    );
    return ((body as { artifacts?: JenkinsArtifact[] }).artifacts ?? []).map((artifact) => ({
      fileName: artifact.fileName,
      relativePath: artifact.relativePath,
    }));
  }

  async downloadArtifact(jobName: string, buildNumber: number, relativePath: string): Promise<Buffer> {
    const { body } = await this.request(
      `${encodeJobPath(jobName)}/${buildNumber}/artifact/${relativePath}`,
      {},
      { binary: true },
    );
    return body as Buffer;
  }
}

export function secondsUntil(startAt: Date, now = new Date()): number {
  return Math.max(0, Math.floor((startAt.getTime() - now.getTime()) / 1000));
}
