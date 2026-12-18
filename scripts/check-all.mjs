import { readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const browserRequested = process.argv.includes('--browser');
const files = (await readdir(new URL('../scripts/', import.meta.url))).filter((name) =>
  /^check-[a-z0-9-]+\.mjs$/.test(name) &&
  name !== 'check-all.mjs' &&
  name !== 'check-real-match.mjs' &&
  (browserRequested || name !== 'check-render.mjs')
);

const results = [];
for (const file of files.sort()) {
  const name = file.replace(/^check-/, '').replace(/\.mjs$/, '');
  const result = await new Promise((resolve) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL(file, import.meta.url))], {
      stdio: 'inherit'
    });
    child.on('close', (code) => resolve(code === 0 ? 'pass' : 'fail'));
  });
  results.push({ check: `check:${name}`, result });
  if (result === 'fail') break;
}

console.table(results);
if (results.some((item) => item.result === 'fail')) process.exit(1);
