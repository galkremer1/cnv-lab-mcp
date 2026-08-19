export type TimeInterval = {
  start: Date;
  end: Date;
};

function toTime(value: Date | string): number {
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

export function normalizeInterval(interval: { start: Date | string; end: Date | string }): TimeInterval {
  const start = new Date(toTime(interval.start));
  const end = new Date(toTime(interval.end));
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error('Invalid reservation interval: start/end must be valid dates');
  }
  if (end.getTime() <= start.getTime()) {
    throw new Error('Invalid reservation interval: end must be after start');
  }
  return { start, end };
}

export function intervalsOverlap(a: TimeInterval, b: TimeInterval): boolean {
  return a.start.getTime() < b.end.getTime() && b.start.getTime() < a.end.getTime();
}

export function mergeOverlaps(reservations: TimeInterval[]): TimeInterval[] {
  const sorted = [...reservations]
    .map(normalizeInterval)
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  if (sorted.length === 0) {
    return [];
  }
  const merged: TimeInterval[] = [{ ...sorted[0] }];
  for (const current of sorted.slice(1)) {
    const last = merged[merged.length - 1];
    if (current.start.getTime() <= last.end.getTime()) {
      if (current.end.getTime() > last.end.getTime()) {
        last.end = current.end;
      }
    } else {
      merged.push({ ...current });
    }
  }
  return merged;
}

export function findGaps(
  reservations: TimeInterval[],
  earliestStart: Date,
  horizonEnd?: Date,
): TimeInterval[] {
  const from = earliestStart.getTime();
  const until = horizonEnd?.getTime() ?? Number.POSITIVE_INFINITY;
  const busy = mergeOverlaps(reservations).filter((interval) => interval.end.getTime() > from);
  const gaps: TimeInterval[] = [];
  let cursor = from;

  for (const block of busy) {
    if (block.start.getTime() > cursor) {
      const gapEnd = Math.min(block.start.getTime(), until);
      if (gapEnd > cursor) {
        gaps.push({ start: new Date(cursor), end: new Date(gapEnd) });
      }
    }
    cursor = Math.max(cursor, block.end.getTime());
    if (cursor >= until) {
      return gaps;
    }
  }

  if (cursor < until) {
    gaps.push({
      start: new Date(cursor),
      end: horizonEnd ?? new Date(cursor + 365 * 24 * 60 * 60 * 1000),
    });
  }
  return gaps;
}

export function findFirstFreeSlot(
  reservations: TimeInterval[],
  durationMs: number,
  earliestStart: Date,
  horizonEnd?: Date,
): TimeInterval | null {
  if (durationMs <= 0) {
    throw new Error('durationMs must be positive');
  }
  for (const gap of findGaps(reservations, earliestStart, horizonEnd)) {
    if (gap.end.getTime() - gap.start.getTime() >= durationMs) {
      return {
        start: gap.start,
        end: new Date(gap.start.getTime() + durationMs),
      };
    }
  }
  return null;
}

export function hasConflict(reservations: TimeInterval[], candidate: TimeInterval): boolean {
  const normalized = normalizeInterval(candidate);
  return mergeOverlaps(reservations).some((existing) => intervalsOverlap(existing, normalized));
}
