import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { account, binary, credentials } from '../src/config.js';

await mkdir(path.dirname(credentials), { recursive: true, mode: 0o700 });
const child = spawn(binary, ['login', '-name', account, '-credentials', credentials, '-no-browser'], {
  stdio: 'inherit',
  shell: false,
});
child.once('error', () => {
  console.error('Install the provider with npm run provider:install.');
  process.exitCode = 1;
});
child.once('exit', (code) => {
  process.exitCode = code ?? 1;
});
