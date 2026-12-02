import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  host: { type: 'string', default: '127.0.0.1' },
  port: { type: 'string', default: process.env.PORT || '8000' },
  strictPort: { type: 'boolean' },
} });
const processResult = spawnSync('python3', [
  '-m', 'http.server', '--bind', values.host, '--directory', 'docs', values.port,
], { stdio: 'inherit' });
process.exitCode = processResult.status ?? 1;
