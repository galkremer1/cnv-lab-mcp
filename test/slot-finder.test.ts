import { describe, expect, it } from 'vitest';

import { findFirstFreeSlot, findGaps, hasConflict, mergeOverlaps } from '../src/slot-finder.js';

const t = (iso: string) => new Date(iso);

describe('slot-finder', () => {
  it('finds a gap between two reservations matching the bm18b-tlv2 pattern', () => {
    const reservations = [
      { start: t('2026-08-18T08:00:00Z'), end: t('2026-08-18T16:00:00Z') },
      { start: t('2026-08-19T08:00:00Z'), end: t('2026-08-19T20:00:00Z') },
    ];
    const slot = findFirstFreeSlot(
      reservations,
      4 * 60 * 60 * 1000,
      t('2026-08-18T16:00:00Z'),
    );
    expect(slot).not.toBeNull();
    expect(slot?.start.toISOString()).toBe('2026-08-18T16:00:00.000Z');
    expect(slot?.end.toISOString()).toBe('2026-08-18T20:00:00.000Z');
  });

  it('skips a gap that is too short and uses the next one', () => {
    const reservations = [
      { start: t('2026-08-18T10:00:00Z'), end: t('2026-08-18T11:00:00Z') },
      { start: t('2026-08-18T11:30:00Z'), end: t('2026-08-18T12:00:00Z') },
    ];
    const slot = findFirstFreeSlot(
      reservations,
      2 * 60 * 60 * 1000,
      t('2026-08-18T10:00:00Z'),
    );
    expect(slot?.start.toISOString()).toBe('2026-08-18T12:00:00.000Z');
  });

  it('detects conflicts', () => {
    const reservations = [
      { start: t('2026-08-18T20:00:00Z'), end: t('2026-08-18T23:59:00Z') },
    ];
    expect(
      hasConflict(reservations, {
        start: t('2026-08-18T21:00:00Z'),
        end: t('2026-08-18T22:00:00Z'),
      }),
    ).toBe(true);
    expect(
      hasConflict(reservations, {
        start: t('2026-08-19T00:00:00Z'),
        end: t('2026-08-19T02:00:00Z'),
      }),
    ).toBe(false);
  });

  it('merges overlapping reservations before computing gaps', () => {
    const merged = mergeOverlaps([
      { start: t('2026-08-18T10:00:00Z'), end: t('2026-08-18T12:00:00Z') },
      { start: t('2026-08-18T11:00:00Z'), end: t('2026-08-18T13:00:00Z') },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].end.toISOString()).toBe('2026-08-18T13:00:00.000Z');
    const gaps = findGaps(merged, t('2026-08-18T09:00:00Z'), t('2026-08-18T14:00:00Z'));
    expect(gaps[0].end.toISOString()).toBe('2026-08-18T10:00:00.000Z');
  });
});
