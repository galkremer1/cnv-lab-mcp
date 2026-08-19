import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import type { ToolContext } from '../context.js';
import { getManagedClusterStatus, importSpokeCluster } from '../clients/k8s.js';
import { errorResult, jsonResult } from './results.js';

export function registerAcmTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'import_spoke_cluster',
    {
      description:
        'Import a spoke into an ACM hub: create ManagedCluster + KlusterletAddonConfig, fetch the generated import Secret, apply manifests to the spoke, poll until Joined/Available.',
      inputSchema: z.object({
        hub_kubeconfig: z.string(),
        spoke_kubeconfig: z.string(),
        cluster_name: z.string(),
        timeout_seconds: z.number().int().positive().optional(),
      }),
    },
    async (args) => {
      try {
        const result = await importSpokeCluster({
          hubKubeconfig: args.hub_kubeconfig as string,
          spokeKubeconfig: args.spoke_kubeconfig as string,
          clusterName: args.cluster_name as string,
          timeoutMs: ((args.timeout_seconds as number | undefined) ?? 600) * 1000,
        });
        return jsonResult(result);
      } catch (err) {
        return errorResult(err, ctx.secrets);
      }
    },
  );

  server.registerTool(
    'get_managed_cluster_status',
    {
      description: 'Read ManagedCluster join/available conditions from the hub.',
      inputSchema: z.object({
        hub_kubeconfig: z.string(),
        cluster_name: z.string(),
      }),
    },
    async (args) => {
      try {
        const status = await getManagedClusterStatus(
          args.hub_kubeconfig as string,
          args.cluster_name as string,
        );
        return jsonResult(status);
      } catch (err) {
        return errorResult(err, ctx.secrets);
      }
    },
  );
}
