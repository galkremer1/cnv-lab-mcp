import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import type { ToolContext } from '../context.js';
import { secondsUntil } from '../clients/jenkins.js';
import { errorResult, jsonResult } from './results.js';

export function registerJenkinsTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'trigger_jenkins_job',
    {
      description:
        'Trigger a Jenkins job with parameters. If start_at is in the future, passes delay=NNNsec so the build does not start immediately.',
      inputSchema: z.object({
        job_name: z.string(),
        parameters: z.record(z.union([z.string(), z.boolean(), z.number()])).optional(),
        start_at: z.string().optional().describe('ISO-8601 time to start the build'),
      }),
    },
    async (args) => {
      try {
        const delaySeconds = args.start_at
          ? secondsUntil(new Date(args.start_at as string))
          : undefined;
        const triggered = await ctx.jenkins.triggerJob(
          args.job_name as string,
          (args.parameters as Record<string, string | boolean | number> | undefined) ?? {},
          delaySeconds,
        );
        return jsonResult({
          job_name: args.job_name,
          delay_seconds: delaySeconds ?? 0,
          queue_id: triggered.queueId,
          queue_url: triggered.queueUrl,
        });
      } catch (err) {
        return errorResult(err, ctx.secrets);
      }
    },
  );

  server.registerTool(
    'get_build_status',
    {
      description: 'Poll Jenkins queue/build state. Returns building/result and a console-log tail.',
      inputSchema: z.object({
        job_name: z.string(),
        build_number: z.number().int().positive().optional(),
        queue_id: z.number().int().positive().optional(),
      }),
    },
    async (args) => {
      try {
        let buildNumber = args.build_number as number | undefined;
        let queue;
        if (!buildNumber && args.queue_id) {
          queue = await ctx.jenkins.getQueueItem(args.queue_id as number);
          buildNumber = queue.executable?.number;
          if (!buildNumber) {
            return jsonResult({
              queued: true,
              queue_id: queue.id,
              why: queue.why,
              cancelled: queue.cancelled,
            });
          }
        }
        if (!buildNumber) {
          throw new Error('Provide build_number or queue_id');
        }
        const build = await ctx.jenkins.getBuild(args.job_name as string, buildNumber);
        const consoleTail = await ctx.jenkins.getConsoleTail(args.job_name as string, buildNumber);
        return jsonResult({
          ...build,
          queue,
          console_tail: consoleTail.slice(-4000),
        });
      } catch (err) {
        return errorResult(err, ctx.secrets);
      }
    },
  );

  server.registerTool(
    'abort_build',
    {
      description: 'Stop a running or queued Jenkins build (job/{name}/{build}/stop).',
      inputSchema: z.object({
        job_name: z.string(),
        build_number: z.number().int().positive(),
      }),
    },
    async (args) => {
      try {
        await ctx.jenkins.stopBuild(args.job_name as string, args.build_number as number);
        return jsonResult({ aborted: true, job_name: args.job_name, build_number: args.build_number });
      } catch (err) {
        return errorResult(err, ctx.secrets);
      }
    },
  );
}
