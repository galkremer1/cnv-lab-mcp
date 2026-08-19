#!/usr/bin/env node
import { loadConfig } from '../src/config.js';
import { createContext } from '../src/context.js';

async function main() {
  const config = loadConfig();
  const ctx = createContext(config);
  const items = await ctx.glpi.listReservableItems('Peripheral');
  process.stderr.write(`GLPI reservable items: ${items.length}\n`);
  if (items[0]) {
    process.stderr.write(`First item: ${items[0].name} (ReservationItem ${items[0].reservationItemId})\n`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
