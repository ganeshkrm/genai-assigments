import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const VENV_DIR = path.join(ROOT_DIR, '.venv');
const SERVER_SCRIPT = path.join(ROOT_DIR, 'llm-eval-providers', 'deepeval_server.py');

const isWin = process.platform === 'win32';

function getVenvPython() {
  return isWin
    ? path.join(VENV_DIR, 'Scripts', 'python.exe')
    : path.join(VENV_DIR, 'bin', 'python');
}

function checkVersion(cmd) {
  return new Promise((resolve) => {
    const proc = spawn(
      cmd,
      ['-c', 'import sys, fastapi, uvicorn, deepeval; raise SystemExit(0 if sys.version_info >= (3, 9) else 1)'],
      { stdio: 'ignore', shell: false }
    );
    proc.on('close', (code) => resolve(code === 0));
    proc.on('error', () => resolve(false));
  });
}

async function resolvePythonExecutable() {
  const venvPython = getVenvPython();
  if (fs.existsSync(venvPython)) {
    return venvPython;
  }
  const cmds = isWin ? ['python', 'py', 'python3'] : ['python3', 'python'];
  for (const cmd of cmds) {
    if (await checkVersion(cmd)) {
      return cmd;
    }
  }
  return null;
}

async function main() {
  if (!fs.existsSync(SERVER_SCRIPT)) {
    console.error(`Error: DeepEval server script not found at ${SERVER_SCRIPT}`);
    process.exit(1);
  }

  const pythonExe = await resolvePythonExecutable();
  if (!pythonExe) {
    console.error('Error: Python environment with DeepEval dependencies not found. Run `npm run setup` (or `npm install`) first.');
    process.exit(1);
  }

  console.log(`Starting DeepEval Python server using: ${pythonExe}`);
  const serverProc = spawn(pythonExe, [SERVER_SCRIPT], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    shell: false,
  });

  serverProc.on('close', (code) => {
    process.exit(code ?? 0);
  });

  serverProc.on('error', (err) => {
    console.error('Failed to start DeepEval server:', err.message);
    process.exit(1);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
