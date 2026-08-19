import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import type { ToolContext } from '../context.js';
import {
  findFirstFreeSlot,
  hasConflict,
  type TimeInterval,
} from '../slot-finder.js';
import { itemMatchesRequirements, matchedCapabilities, type ClusterRequirements } from '../matching.js';
import { toGlpiDateTime, type GlpiReservation } from '../clients/glpi.js';
import { errorResult, jsonResult } from './results.js';

const requirementsSchema = z
  .object({
    tags: z.array(z.string()).optional(),
    text: z.string().optional(),
    min_nodes: z.number().int().positive().optional(),
    sriov: z.boolean().optional(),
    gpu: z.boolean().optional(),
  })
  .optional();

function reservationsToIntervals(reservations: GlpiReservation[]): TimeInterval[] {
  return reservations.map((reservation) => ({
    start: new Date(reservation.begin.replace(' ', 'T')),
    end: new Date(reservation.end.replace(' ', 'T')),
  }));
}

async function availabilityForItem(
  ctx: ToolContext,
  reservationItemId: number,
  durationMinutes?: number,
  earliestStart?: Date,
) {
  const reservations = await ctx.glpi.listReservations(reservationItemId);
  const intervals = reservationsToIntervals(reservations);
  const from = earliestStart ?? new Date();
  const slot =
    durationMinutes !== undefined
      ? findFirstFreeSlot(intervals, durationMinutes * 60 * 1000, from)
      : undefined;
  return {
    reservations: reservations.map((reservation) => ({
      id: reservation.id,
      begin: reservation.begin,
      end: reservation.end,
      comment: reservation.comment,
      users_id: reservation.users_id,
    })),
    firstAvailableSlot: slot
      ? { start: slot.start.toISOString(), end: slot.end.toISOString() }
      : undefined,
  };
}

export function registerReservationTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'list_reservable_items',
    {
      description:
        'Search GLPI for reservable assets (default itemtype Peripheral). Returns id, name, comment/capability text, and linked ReservationItem id.',
      inputSchema: z.object({
        itemtype: z.string().optional().describe('GLPI itemtype to search. Default: Peripheral'),
        filter: z.string().optional().describe('Case-insensitive substring filter on name/comment'),
      }),
    },
    async (args) => {
      try {
        const items = await ctx.glpi.listReservableItems(
          (args.itemtype as string | undefined) ?? 'Peripheral',
          args.filter as string | undefined,
        );
        return jsonResult({ items });
      } catch (err) {
        return errorResult(err, ctx.secrets);
      }
    },
  );

  server.registerTool(
    'check_availability',
    {
      description:
        'Fetch the full reservation list for one ReservationItem (paginated correctly) and compute free gaps / the first slot of duration_minutes.',
      inputSchema: z.object({
        reservation_item_id: z.number().int().positive(),
        earliest_start: z.string().optional().describe('ISO-8601 earliest start'),
        duration_minutes: z.number().int().positive().optional(),
      }),
    },
    async (args) => {
      try {
        const result = await availabilityForItem(
          ctx,
          args.reservation_item_id as number,
          args.duration_minutes as number | undefined,
          args.earliest_start ? new Date(args.earliest_start as string) : undefined,
        );
        return jsonResult(result);
      } catch (err) {
        return errorResult(err, ctx.secrets);
      }
    },
  );

  server.registerTool(
    'find_available_cluster',
    {
      description:
        'Find reservable clusters matching requirements and rank them by earliest free slot of duration_minutes. Proposes slots only — does not book.',
      inputSchema: z.object({
        requirements: requirementsSchema,
        duration_minutes: z.number().int().positive(),
        earliest_start: z.string().optional(),
        limit: z.number().int().positive().optional(),
        itemtype: z.string().optional(),
      }),
    },
    async (args) => {
      try {
        const requirements = args.requirements as ClusterRequirements | undefined;
        const durationMinutes = args.duration_minutes as number;
        const earliestStart = args.earliest_start
          ? new Date(args.earliest_start as string)
          : new Date();
        const limit = (args.limit as number | undefined) ?? 3;
        const items = await ctx.glpi.listReservableItems(
          (args.itemtype as string | undefined) ?? 'Peripheral',
        );
        const candidates = items.filter((item) => itemMatchesRequirements(item, requirements));
        const ranked = [];
        for (const item of candidates) {
          const availability = await availabilityForItem(
            ctx,
            item.reservationItemId,
            durationMinutes,
            earliestStart,
          );
          if (!availability.firstAvailableSlot) {
            continue;
          }
          ranked.push({
            reservation_item_id: item.reservationItemId,
            item_id: item.itemId,
            name: item.name,
            comment: item.comment,
            matched_capabilities: matchedCapabilities(item, requirements),
            start: availability.firstAvailableSlot.start,
            end: availability.firstAvailableSlot.end,
          });
        }
        ranked.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
        return jsonResult({
          candidates: ranked.slice(0, limit),
          matched: candidates.length,
          note: 'This tool only proposes slots. Call reserve_cluster with a chosen reservation_item_id and start/end to book.',
        });
      } catch (err) {
        return errorResult(err, ctx.secrets);
      }
    },
  );

  server.registerTool(
    'reserve_cluster',
    {
      description:
        'Create a GLPI reservation. Always sets users_id from the authenticated session. Re-validates for conflicts immediately before booking.',
      inputSchema: z.object({
        reservation_item_id: z.number().int().positive(),
        start: z.string().optional().describe('ISO-8601 start'),
        end: z.string().optional().describe('ISO-8601 end'),
        duration_minutes: z.number().int().positive().optional(),
        comment: z.string().optional(),
      }),
    },
    async (args) => {
      try {
        const reservationItemId = args.reservation_item_id as number;
        const reservations = await ctx.glpi.listReservations(reservationItemId);
        const intervals = reservationsToIntervals(reservations);
        let start: Date;
        let end: Date;
        if (args.start && args.end) {
          start = new Date(args.start as string);
          end = new Date(args.end as string);
        } else if (args.duration_minutes) {
          const slot = findFirstFreeSlot(
            intervals,
            (args.duration_minutes as number) * 60 * 1000,
            args.start ? new Date(args.start as string) : new Date(),
          );
          if (!slot) {
            throw new Error('No free slot found for the requested duration');
          }
          start = slot.start;
          end = slot.end;
        } else {
          throw new Error('Provide start+end, or duration_minutes (optionally with start as earliest_start)');
        }
        const candidate = { start, end };
        if (hasConflict(intervals, candidate)) {
          throw new Error(
            `Reservation conflicts with an existing booking on item ${reservationItemId} for ${start.toISOString()}–${end.toISOString()}`,
          );
        }
        const created = await ctx.glpi.createReservation({
          reservationItemId,
          begin: toGlpiDateTime(start),
          end: toGlpiDateTime(end),
          comment: args.comment as string | undefined,
        });
        return jsonResult({
          reservation_id: created.id,
          reservation_item_id: created.reservationitems_id,
          start: created.begin,
          end: created.end,
          users_id: created.users_id,
          comment: created.comment,
        });
      } catch (err) {
        return errorResult(err, ctx.secrets);
      }
    },
  );

  server.registerTool(
    'cancel_reservation',
    {
      description: 'Delete/release a GLPI reservation by id.',
      inputSchema: z.object({
        reservation_id: z.number().int().positive(),
      }),
    },
    async (args) => {
      try {
        await ctx.glpi.deleteReservation(args.reservation_id as number);
        return jsonResult({ cancelled: args.reservation_id });
      } catch (err) {
        return errorResult(err, ctx.secrets);
      }
    },
  );
}
