import { spawn, execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const CLIENT_DIR = path.join(ROOT_DIR, 'client');
const VENV_DIR = path.join(ROOT_DIR, '.venv');
const PIDS_FILE = path.join(ROOT_DIR, '.pids.json');
const ENV_FILE = path.join(ROOT_DIR, '.env');
const DEEPEVAL_SCRIPT = path.join(ROOT_DIR, 'llm-eval-providers', 'deepeval_server.py');

const isWin = process.platform === 'win32';

function loadEnvPorts() {
  let port = 3001;
  let deepevalPort = 8000;
  let moderationPort = 3002;
  if (fs.existsSync(ENV_FILE)) {
    const content = fs.readFileSync(ENV_FILE, 'utf-8');
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^"|"$/g, '');
      if (key === 'PORT' && /^\d+$/.test(val)) port = Number(val);
      if (key === 'DEEPEVAL_PORT' && /^\d+$/.test(val)) deepevalPort = Number(val);
      if (key === 'MODERATION_PORT' && /^\d+$/.test(val)) moderationPort = Number(val);
    }
  }
  return { clientPort: 3000, serverPort: port, deepevalPort, moderationPort };
}

function getVenvPython() {
  return isWin
    ? path.join(VENV_DIR, 'Scripts', 'python.exe')
    : path.join(VENV_DIR, 'bin', 'python');
}

function checkPython(cmd) {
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
    if (await checkPython(cmd)) {
      return cmd;
    }
  }
  return null;
}

function pipeWithPrefix(stream, prefix, target) {
  if (!stream) return;
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.length > 0) {
        target.write(`${prefix} ${line}\n`);
      }
    }
  });
  stream.on('end', () => {
    if (buffer.length > 0) {
      target.write(`${prefix} ${buffer}\n`);
    }
  });
}

function killProcessTree(pid) {
  if (!pid) return;
  try {
    if (isWin) {
      execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' });
    } else {
      process.kill(-pid, 'SIGTERM');
    }
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already exited
    }
  }
}

async function main() {
  const ports = loadEnvPorts();
  const pythonExe = await resolvePythonExecutable();

  if (!fs.existsSync(path.join(CLIENT_DIR, 'node_modules'))) {
    console.error('Error: Client dependencies not found. Please run `npm run setup` (or `npm install`) first.');
    process.exit(1);
  }

  if (!pythonExe) {
    console.error('Error: Python environment with DeepEval dependencies not found. Please run `npm run setup` (or `npm install`) first.');
    process.exit(1);
  }

  const moderationDir = path.join(ROOT_DIR, 'moderation-layer');
  const moderationEntry = path.join(moderationDir, 'dist', 'server.js');
  const moderationAvailable = fs.existsSync(moderationEntry);

  console.log('==================================================');
  console.log('  Starting All Services (Frontend + Backend + DeepEval + Moderation)');
  console.log(`  - Frontend (Vite):     http://localhost:${ports.clientPort}`);
  console.log(`  - Backend (Express):   http://localhost:${ports.serverPort}`);
  console.log(`  - DeepEval (Python):   http://localhost:${ports.deepevalPort}`);
  console.log(`  - Moderation (Guard):  http://localhost:${ports.moderationPort}`);
  console.log('  Run `npm run stop` in any terminal to stop all services.');
  console.log('==================================================\n');

  if (!moderationAvailable) {
    console.error('Error: Moderation layer build not found at moderation-layer/dist/server.js. Please run `npm run setup` first.');
    process.exit(1);
  }

  const children = [];
  let shuttingDown = false;

  const spawnService = (name, prefix, cmd, args, cwd) => {
    const actualCmd = isWin && /\.(cmd|bat)$/i.test(cmd) ? 'cmd.exe' : cmd;
    const actualArgs = isWin && /\.(cmd|bat)$/i.test(cmd) ? ['/c', cmd, ...args] : args;
    const proc = spawn(actualCmd, actualArgs, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      detached: !isWin,
    });
    pipeWithPrefix(proc.stdout, prefix, process.stdout);
    pipeWithPrefix(proc.stderr, prefix, process.stderr);
    proc.on('exit', (code, signal) => {
      if (!shuttingDown) {
        console.log(`${prefix} exited (code=${code}, signal=${signal})`);
      }
    });
    children.push({ name, pid: proc.pid, proc });
    return proc;
  };

  // 1. Backend Express Server
  spawnService(
    'server',
    '[SERVER]',
    process.execPath,
    [
      '--watch-path=server',
      '--watch-path=src/scripts',
      '--watch-path=src/config',
      '--watch-path=.env',
      'server/index.js',
    ],
    ROOT_DIR
  );

  // 2. Frontend Vite Client
  const npmCmd = isWin ? 'npm.cmd' : 'npm';
  spawnService('client', '[CLIENT]', npmCmd, ['run', 'dev'], CLIENT_DIR);

  // 3. Python DeepEval FastAPI Server
  spawnService('deepeval', '[DEEPEVAL]', pythonExe, [DEEPEVAL_SCRIPT], ROOT_DIR);

  // 4. Moderation Guardrail Gateway (Node/Express on its own port)
  spawnService('moderation', '[MODERATION]', process.execPath, ['dist/server.js'], moderationDir);

  // Save PIDs for cross-terminal stop script
  const pidsPayload = {
    startedAt: new Date().toISOString(),
    rootDir: ROOT_DIR,
    ports,
    processes: children.map((c) => ({ name: c.name, pid: c.pid })),
  };
  fs.writeFileSync(PIDS_FILE, JSON.stringify(pidsPayload, null, 2), 'utf-8');

  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('\nStopping all services...');
    for (const child of children) {
      killProcessTree(child.pid);
    }
    try {
      if (fs.existsSync(PIDS_FILE)) fs.unlinkSync(PIDS_FILE);
    } catch {
      // ignore
    }
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start services:', err);
  process.exit(1);
});
