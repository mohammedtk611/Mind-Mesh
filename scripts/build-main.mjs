import esbuild from 'esbuild';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

async function build() {
  try {
    // Build Main Process
    await esbuild.build({
      entryPoints: [path.resolve(rootDir, 'src/main/index.ts')],
      bundle: true,
      platform: 'node',
      target: 'node20',
      outfile: path.resolve(rootDir, 'dist/main/index.js'),
      external: ['electron', 'pg-native'],
      format: 'cjs',
      sourcemap: true
    });

    // Build Preload Script
    await esbuild.build({
      entryPoints: [path.resolve(rootDir, 'src/preload/index.ts')],
      bundle: true,
      platform: 'node',
      target: 'node20',
      outfile: path.resolve(rootDir, 'dist/preload/index.js'),
      external: ['electron'],
      format: 'cjs',
      sourcemap: true
    });

    console.log('[Build] Main and preload compiled successfully.');
  } catch (err) {
    console.error('[Build Error]', err);
    process.exit(1);
  }
}

build();
