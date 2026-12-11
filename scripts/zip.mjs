// Packages dist/ into tabvault-<version>.zip for the Chrome Web Store (uses the OS zip tool).
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
if (!existsSync(resolve(dist, 'manifest.json'))) {
  console.error('dist/ not found — run `npm run build` first.');
  process.exit(1);
}
const { version } = JSON.parse(readFileSync(resolve(dist, 'manifest.json'), 'utf8'));
const out = resolve(root, `tabvault-${version}.zip`);
rmSync(out, { force: true });
if (process.platform === 'win32') {
  execSync(`powershell -NoProfile -Command "Compress-Archive -Path '${dist}\\*' -DestinationPath '${out}'"`, { stdio: 'inherit' });
} else {
  execSync(`cd "${dist}" && zip -r -q "${out}" .`, { stdio: 'inherit' });
}
console.log(`Created ${out}`);
