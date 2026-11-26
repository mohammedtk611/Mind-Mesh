import { spawn } from 'child_process';
import { createServer } from 'vite';
import esbuild from 'esbuild';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

async function startDev() {
  console.log('[Dev] Starting Vite dev server...');
  const viteServer = await createServer({
    configFile: path.resolve(rootDir, 'vite.config.ts'),
    server: { port: 5173 }
  });
  await viteServer.listen();
  console.log('[Dev] Vite listening at http://localhost:5173');

  // Build main & preload
  console.log('[Dev] Compiling main & preload...');
  await esbuild.build({
    entryPoints: [path.resolve(rootDir, 'src/main/index.ts')],
    bundle: true,
    platform: 'node',
    target: 'node20',
    outfile: path.resolve(rootDir, 'dist/main/index.js'),
    external: ['electron', 'pg-native'],
    format: 'cjs',
    sourcemap: 'inline'
  });

  await esbuild.build({
    entryPoints: [path.resolve(rootDir, 'src/preload/index.ts')],
    bundle: true,
    platform: 'node',
    target: 'node20',
    outfile: path.resolve(rootDir, 'dist/preload/index.js'),
    external: ['electron'],
    format: 'cjs',
    sourcemap: 'inline'
  });

  console.log('[Dev] Launching Electron...');
  const electronBin = process.platform === 'win32'
    ? path.resolve(rootDir, 'node_modules', '.bin', 'electron.cmd')
    : path.resolve(rootDir, 'node_modules', '.bin', 'electron');

  const electronProcess = spawn(electronBin, ['.'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: true,
    env: {
      ...process.env,
      ELECTRON_DEV: 'true',
      VITE_DEV_SERVER_URL: 'http://localhost:5173'
    }
  });

  electronProcess.on('close', async (code) => {
    console.log(`[Dev] Electron closed with code ${code}. Shutting down Vite...`);
    await viteServer.close();
    process.exit(code ?? 0);
  });
}

startDev().catch((err) => {
  console.error('[Dev Error]', err);
  process.exit(1);
});
