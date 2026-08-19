import { describe, expect, it } from 'vitest';

import { itemMatchesRequirements } from '../src/matching.js';
import { findFirstFreeSlot } from '../src/slot-finder.js';

describe('find_available_cluster ranking', () => {
  it('ranks matching items by earliest free slot', () => {
    const items = [
      {
        reservationItemId: 1,
        itemId: 1,
        itemtype: 'Peripheral',
        name: 'bm-later',
        comment: 'SR-IOV',
        busy: [{ start: new Date('2026-08-19T00:00:00Z'), end: new Date('2026-08-20T04:00:00Z') }],
      },
      {
        reservationItemId: 2,
        itemId: 2,
        itemtype: 'Peripheral',
        name: 'bm-soon',
        comment: 'SR-IOV Jumbo',
        busy: [] as Array<{ start: Date; end: Date }>,
      },
      {
        reservationItemId: 3,
        itemId: 3,
        itemtype: 'Peripheral',
        name: 'bm-gpu',
        comment: 'GPU only',
        busy: [],
      },
    ];
    const earliest = new Date('2026-08-19T00:00:00Z');
    const ranked = items
      .filter((item) => itemMatchesRequirements(item, { sriov: true }))
      .map((item) => ({
        name: item.name,
        slot: findFirstFreeSlot(item.busy, 2 * 60 * 60 * 1000, earliest),
      }))
      .filter((row) => row.slot)
      .sort((a, b) => a.slot!.start.getTime() - b.slot!.start.getTime());

    expect(ranked.map((row) => row.name)).toEqual(['bm-soon', 'bm-later']);
    expect(ranked[0].slot?.start.toISOString()).toBe('2026-08-19T00:00:00.000Z');
  });
});
