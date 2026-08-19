import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import type { ToolContext } from '../context.js';
import {
  findDataZipArtifact,
  parseClusterCredentials,
  parseClusterInfo,
  readClusterInfoEntries,
  readKubeconfigEntries,
} from '../artifacts.js';
import { errorResult, jsonResult } from './results.js';

async function resolveBuild(ctx: ToolContext, jobName: string, buildNumber?: number, clusterName?: string) {
  if (buildNumber) {
    return ctx.jenkins.getBuild(jobName, buildNumber);
  }
  if (clusterName) {
    return ctx.jenkins.findBuildForCluster(jobName, clusterName);
  }
  throw new Error('Provide build_number or cluster_name');
}

async function downloadDataZip(ctx: ToolContext, jobName: string, buildNumber: number): Promise<Buffer> {
  const artifacts = await ctx.jenkins.listArtifacts(jobName, buildNumber);
  const zip = findDataZipArtifact(artifacts);
  if (!zip) {
    throw new Error(
      `No *-data.zip artifact on ${jobName} #${buildNumber}. Artifacts present: ${artifacts.map((a) => a.fileName).join(', ') || '(none)'}`,
    );
  }
  return ctx.jenkins.downloadArtifact(jobName, buildNumber, zip.relativePath);
}

export function registerClusterTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'get_cluster_info',
    {
      description:
        'Return non-sensitive cluster metadata from a deploy job *-data.zip (deploydata.json, metadata.json, console/API URLs). Does not read kubeconfig or kubeadmin-password.',
      inputSchema: z.object({
        job_name: z.string(),
        build_number: z.number().int().positive().optional(),
        cluster_name: z.string().optional(),
      }),
    },
    async (args) => {
      try {
        const jobName = args.job_name as string;
        const build = await resolveBuild(
          ctx,
          jobName,
          args.build_number as number | undefined,
          args.cluster_name as string | undefined,
        );
        if (build.building && build.result !== 'SUCCESS') {
          const artifacts = await ctx.jenkins.listArtifacts(jobName, build.number);
          if (!findDataZipArtifact(artifacts)) {
            return jsonResult({
              build,
              artifacts_ready: false,
              message: 'Build is still running and *-data.zip has not been archived yet.',
            });
          }
        }
        const zipBuffer = await downloadDataZip(ctx, jobName, build.number);
        const entries = await readClusterInfoEntries(zipBuffer);
        const info = parseClusterInfo(entries);
        return jsonResult({
          build: {
            number: build.number,
            result: build.result,
            building: build.building,
            url: build.url,
          },
          cluster: info,
        });
      } catch (err) {
        return errorResult(err, ctx.secrets);
      }
    },
  );

  server.registerTool(
    'get_cluster_kubeconfig',
    {
      description:
        'Extract auth/kubeconfig and auth/kubeadmin-password from a deploy job *-data.zip in memory. Returns cluster-admin credentials — do not echo them back in chat.',
      inputSchema: z.object({
        job_name: z.string(),
        build_number: z.number().int().positive().optional(),
        cluster_name: z.string().optional(),
      }),
    },
    async (args) => {
      try {
        const jobName = args.job_name as string;
        const build = await resolveBuild(
          ctx,
          jobName,
          args.build_number as number | undefined,
          args.cluster_name as string | undefined,
        );
        const zipBuffer = await downloadDataZip(ctx, jobName, build.number);
        const entries = await readKubeconfigEntries(zipBuffer);
        const credentials = parseClusterCredentials(entries);
        return jsonResult({
          build_number: build.number,
          kubeconfig: credentials.kubeconfig,
          kubeadmin_password: credentials.kubeadminPassword,
          warning:
            'These are cluster-admin credentials. Do not log them or paste them back into chat unless the user explicitly asked.',
        });
      } catch (err) {
        return errorResult(err, ctx.secrets);
      }
    },
  );
}
