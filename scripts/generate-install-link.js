#!/usr/bin/env node
/**
 * Regenerates the Cursor "Add to Cursor" install-link payload.
 * Encoded config MUST only contain blank env values — never real tokens.
 */
import { writeFileSync } from 'node:fs';

const config = {
  command: 'npx',
  args: ['-y', 'cnv-lab-mcp'],
  env: {
    GLPI_BASE_URL: '',
    GLPI_USER_TOKEN: '',
    JENKINS_BASE_URL: '',
    JENKINS_USER: '',
    JENKINS_API_TOKEN: '',
  },
};

const encoded = Buffer.from(JSON.stringify(config), 'utf8').toString('base64');
const url = `cursor://anysphere.cursor-deeplink/mcp/install?name=cnv-lab-mcp&config=${encoded}`;
const markdown = `[![Add to Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](${url})`;

process.stdout.write(`${markdown}\n`);
process.stdout.write(`\nBASE64:\n${encoded}\n`);

if (process.argv.includes('--write-snippet')) {
  writeFileSync(
    new URL('../install-link.snippet.md', import.meta.url),
    `${markdown}\n`,
    'utf8',
  );
}
