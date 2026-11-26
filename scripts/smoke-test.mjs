import { spawn } from 'child_process';
import path from 'path';

const cleanEnv = { ...process.env };
delete cleanEnv.ELECTRON_RUN_AS_NODE;

const isWin = process.platform === 'win32';
const electronBinary = isWin
  ? path.resolve('node_modules/electron/dist/electron.exe')
  : path.resolve('node_modules/.bin/electron');

const child = spawn(electronBinary, ['.', '--smoke-test'], {
  env: cleanEnv,
  stdio: 'inherit'
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
