#!/usr/bin/env node
import { loadConfig } from '../src/config.js';
import { createContext } from '../src/context.js';
import { findDataZipArtifact, parseClusterInfo, readClusterInfoEntries } from '../src/artifacts.js';

async function main() {
  const config = loadConfig();
  const ctx = createContext(config);
  const items = await ctx.glpi.listReservableItems('Peripheral');
  process.stderr.write(`GLPI reservable items: ${items.length}\n`);
  if (items[0]) {
    process.stderr.write(`First item: ${items[0].name} (ReservationItem ${items[0].reservationItemId})\n`);
  }

  const jobName = process.env.SMOKE_JOB;
  const clusterName = process.env.SMOKE_CLUSTER;
  if (jobName && clusterName) {
    const build = await ctx.jenkins.findBuildForCluster(jobName, clusterName);
    process.stderr.write(`Jenkins ${jobName} #${build.number} result=${build.result}\n`);
    const artifacts = await ctx.jenkins.listArtifacts(jobName, build.number);
    const zip = findDataZipArtifact(artifacts);
    if (!zip) {
      throw new Error('No *-data.zip artifact on the latest matching build');
    }
    const buffer = await ctx.jenkins.downloadArtifact(jobName, build.number, zip.relativePath);
    const info = parseClusterInfo(await readClusterInfoEntries(buffer));
    process.stderr.write(`cluster=${info.clusterName} infra=${info.infraId} cnv=${info.cnvVersion}\n`);
    process.stderr.write(`console=${info.consoleUrl}\n`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
