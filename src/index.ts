#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { loadConfig } from './config.js';
import { createContext } from './context.js';
import { loadCatalog } from './scenarios/loader.js';
import { registerReservationTools } from './tools/reservations.js';
import { registerJenkinsTools } from './tools/jenkins.js';
import { registerClusterTools } from './tools/cluster.js';
import { registerAcmTools } from './tools/acm.js';
import { registerScenarioTools } from './tools/scenarios.js';

function createServer(): McpServer {
  const config = loadConfig();
  const ctx = createContext(config);
  loadCatalog();

  const server = new McpServer({
    name: 'cnv-lab-mcp',
    version: '0.1.0',
  });

  registerReservationTools(server, ctx);
  registerJenkinsTools(server, ctx);
  registerClusterTools(server, ctx);
  registerAcmTools(server, ctx);
  registerScenarioTools(server, ctx);
  return server;
}

async function main(): Promise<void> {
  try {
    const server = createServer();
    const transport = new StdioServerTransport();
    await server.connect(transport);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(message);
    process.exit(1);
  }
}

void main();
