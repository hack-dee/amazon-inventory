import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BUILD_DIR = path.join(ROOT, 'dist');
const STATIC_FILES = ['index.html', 'dropshipper.html', '_routes.json'];

await mkdir(BUILD_DIR, { recursive: true });
for (const file of STATIC_FILES) {
  await copyFile(path.join(ROOT, file), path.join(BUILD_DIR, file));
}
await mkdir(path.join(BUILD_DIR, 'dropshipper'), { recursive: true });
await copyFile(
  path.join(ROOT, 'dropshipper.html'),
  path.join(BUILD_DIR, 'dropshipper', 'index.html')
);

console.log(`Built ${STATIC_FILES.length + 1} static files in ${BUILD_DIR}.`);
