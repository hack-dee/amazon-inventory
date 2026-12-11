import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BUILD_DIR = path.join(ROOT, 'dist');
const STATIC_FILES = ['index.html', 'dropshipper.html', '_redirects', '_routes.json'];

await mkdir(BUILD_DIR, { recursive: true });
for (const file of STATIC_FILES) {
  await copyFile(path.join(ROOT, file), path.join(BUILD_DIR, file));
}

console.log(`Built ${STATIC_FILES.length} static files in ${BUILD_DIR}.`);
