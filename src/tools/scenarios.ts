import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import type { ToolContext } from '../context.js';
import { getScenario, loadCatalog } from '../scenarios/loader.js';
import { applyTemplate, type Scenario } from '../scenarios/types.js';
import { itemMatchesRequirements, matchedCapabilities, type ClusterRequirements } from '../matching.js';
import { findFirstFreeSlot } from '../slot-finder.js';
import { reservationsToIntervals, toGlpiDateTime } from '../clients/glpi.js';
import { secondsUntil } from '../clients/jenkins.js';
import { errorResult, jsonResult } from './results.js';

const overridesSchema = z
  .object({
    version: z.string().optional(),
    iib: z.string().optional(),
    durationMinutes: z.number().int().positive().optional(),
    earliest_start: z.string().optional(),
    requirements: z
      .object({
        tags: z.array(z.string()).optional(),
        text: z.string().optional(),
        min_nodes: z.number().int().positive().optional(),
        sriov: z.boolean().optional(),
        gpu: z.boolean().optional(),
      })
      .optional(),
  })
  .optional();

export type PlannedRole = {
  role: string;
  reservation_item_id: number;
  item_name: string;
  matched_capabilities: string[];
  start: string;
  end: string;
  jenkins_job: string;
  jenkins_parameters: Record<string, string | boolean | number>;
};

export type ScenarioPlan = {
  scenario_id: string;
  post_steps: string[];
  roles: PlannedRole[];
};

async function buildPlan(
  ctx: ToolContext,
  scenario: Scenario,
  overrides: z.infer<typeof overridesSchema>,
): Promise<ScenarioPlan> {
  const vars = { version: overrides?.version ?? '5.0' };
  const durationMinutes = overrides?.durationMinutes;
  const earliestStart = overrides?.earliest_start
    ? new Date(overrides.earliest_start)
    : new Date();
  const roles: PlannedRole[] = [];
  const claimed = new Set<number>();

  for (const role of scenario.clusterRoles) {
    const requirements = {
      ...(role.requirements ?? {}),
      ...(overrides?.requirements ?? {}),
    } as ClusterRequirements;
    const items = (await ctx.glpi.listReservableItems('Peripheral')).filter(
      (item) => itemMatchesRequirements(item, requirements) && !claimed.has(item.reservationItemId),
    );
    const minutes = durationMinutes ?? role.durationMinutesDefault;
    const options: PlannedRole[] = [];
    for (const item of items) {
      try {
        const reservations = await ctx.glpi.listReservations(item.reservationItemId);
        const intervals = reservationsToIntervals(reservations);
        const slot = findFirstFreeSlot(intervals, minutes * 60 * 1000, earliestStart);
        if (!slot) {
          continue;
        }
        const job = applyTemplate(role.jenkinsJob, vars);
        const parameters: Record<string, string | boolean | number> = {
          ...role.jenkinsParameters,
          CLUSTER_NAME: item.name,
        };
        if (overrides?.iib) {
          parameters.IIB_IMAGE = overrides.iib;
        }
        options.push({
          role: role.role,
          reservation_item_id: item.reservationItemId,
          item_name: item.name,
          matched_capabilities: matchedCapabilities(item, requirements),
          start: slot.start.toISOString(),
          end: slot.end.toISOString(),
          jenkins_job: job,
          jenkins_parameters: parameters,
        });
      } catch {
        // One cluster with unreadable reservations must not fail planning for the rest.
        continue;
      }
    }
    options.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
    const selected = options[0];
    if (!selected) {
      throw new Error(
        `No available cluster found for scenario role "${role.role}" with the given requirements/duration`,
      );
    }
    claimed.add(selected.reservation_item_id);
    roles.push(selected);
  }

  return {
    scenario_id: scenario.id,
    post_steps: scenario.postSteps ?? [],
    roles,
  };
}

export function registerScenarioTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'list_scenarios',
    {
      description: 'List built-in end-to-end scenario presets (id, name, description, overridable fields).',
      inputSchema: z.object({}),
    },
    async () => {
      try {
        const catalog = loadCatalog();
        return jsonResult({
          scenarios: catalog.map((scenario) => ({
            id: scenario.id,
            name: scenario.name,
            description: scenario.description,
            roles: scenario.clusterRoles.map((role) => role.role),
            post_steps: scenario.postSteps ?? [],
            overridable: scenario.overridable,
          })),
        });
      } catch (err) {
        return errorResult(err, ctx.secrets);
      }
    },
  );

  server.registerTool(
    'plan_scenario',
    {
      description:
        'Resolve a scenario into a concrete unbooked plan (candidate clusters, windows, Jenkins parameters). Books and triggers nothing.',
      inputSchema: z.object({
        scenario_id: z.string(),
        overrides: overridesSchema,
      }),
    },
    async (args) => {
      try {
        const scenario = getScenario(args.scenario_id as string);
        const plan = await buildPlan(ctx, scenario, args.overrides as z.infer<typeof overridesSchema>);
        return jsonResult({
          plan,
          note: 'This is a proposal only. Pass this plan to execute_scenario to reserve and trigger deploys.',
        });
      } catch (err) {
        return errorResult(err, ctx.secrets);
      }
    },
  );

  server.registerTool(
    'execute_scenario',
    {
      description:
        'Execute a plan from plan_scenario: reserve each role, trigger Jenkins jobs (delayed if start is in the future). ACM import runs only if wait_timeout_seconds is set and builds complete.',
      inputSchema: z.object({
        plan: z.object({
          scenario_id: z.string(),
          post_steps: z.array(z.string()).optional(),
          roles: z.array(
            z.object({
              role: z.string(),
              reservation_item_id: z.number(),
              item_name: z.string(),
              matched_capabilities: z.array(z.string()).optional(),
              start: z.string(),
              end: z.string(),
              jenkins_job: z.string(),
              jenkins_parameters: z.record(z.union([z.string(), z.boolean(), z.number()])),
            }),
          ),
        }),
        wait_timeout_seconds: z.number().int().nonnegative().optional(),
      }),
    },
    async (args) => {
      try {
        const plan = args.plan as ScenarioPlan;
        const steps: unknown[] = [];
        for (const role of plan.roles) {
          const created = await ctx.glpi.createReservation({
            reservationItemId: role.reservation_item_id,
            begin: toGlpiDateTime(new Date(role.start)),
            end: toGlpiDateTime(new Date(role.end)),
            comment: `cnv-lab-mcp scenario ${plan.scenario_id} role ${role.role}`,
          });
          const delay = secondsUntil(new Date(role.start));
          const triggered = await ctx.jenkins.triggerJob(
            role.jenkins_job,
            role.jenkins_parameters,
            delay,
          );
          steps.push({
            role: role.role,
            reservation_id: created.id,
            users_id: created.users_id,
            cluster: role.item_name,
            jenkins_job: role.jenkins_job,
            queue_id: triggered.queueId,
            delay_seconds: delay,
          });
        }
        const pendingPostSteps = plan.post_steps ?? [];
        return jsonResult({
          scenario_id: plan.scenario_id,
          steps,
          pending_post_steps: pendingPostSteps,
          message:
            pendingPostSteps.length > 0
              ? 'Reservations and deploys were triggered. ACM import requires kubeconfigs from completed builds — call get_cluster_kubeconfig then import_spoke_cluster after the hub and spoke jobs succeed.'
              : 'Reservations and deploys were triggered.',
        });
      } catch (err) {
        return errorResult(err, ctx.secrets);
      }
    },
  );
}
