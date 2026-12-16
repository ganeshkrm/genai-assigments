import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const CLIENT_DIR = path.join(ROOT_DIR, 'client');
const MODERATION_DIR = path.join(ROOT_DIR, 'moderation-layer');
const VENV_DIR = path.join(ROOT_DIR, '.venv');
const REQ_FILE = path.join(ROOT_DIR, 'requirements.txt');
const ENV_FILE = path.join(ROOT_DIR, '.env');
const ENV_EXAMPLE = path.join(ROOT_DIR, '.env.example');

const isWin = process.platform === 'win32';
// True when invoked by the root package.json "postinstall" hook (root deps already installed).
const isPostinstall = process.env.npm_lifecycle_event === 'postinstall';

function getVenvPython() {
  return isWin
    ? path.join(VENV_DIR, 'Scripts', 'python.exe')
    : path.join(VENV_DIR, 'bin', 'python');
}

function runCommand(cmd, args, options = {}) {
  return new Promise((resolve) => {
    const actualCmd = isWin && /\.(cmd|bat)$/i.test(cmd) ? 'cmd.exe' : cmd;
    const actualArgs = isWin && /\.(cmd|bat)$/i.test(cmd) ? ['/c', cmd, ...args] : args;
    const proc = spawn(actualCmd, actualArgs, {
      stdio: 'inherit',
      shell: false,
      ...options,
    });
    proc.on('close', (code) => resolve(code === 0));
    proc.on('error', (err) => {
      console.error(`Command error (${cmd}):`, err.message);
      resolve(false);
    });
  });
}

function runCapture(cmd, args, options = {}) {
  return new Promise((resolve) => {
    const actualCmd = isWin && /\.(cmd|bat)$/i.test(cmd) ? 'cmd.exe' : cmd;
    const actualArgs = isWin && /\.(cmd|bat)$/i.test(cmd) ? ['/c', cmd, ...args] : args;
    const proc = spawn(actualCmd, actualArgs, { shell: false, ...options });
    let stdout = '';
    let stderr = '';
    if (proc.stdout) proc.stdout.on('data', (d) => (stdout += d.toString()));
    if (proc.stderr) proc.stderr.on('data', (d) => (stderr += d.toString()));
    proc.on('close', (code) => resolve({ ok: code === 0, stdout, stderr }));
    proc.on('error', (err) => resolve({ ok: false, stdout, stderr: err.message }));
  });
}

function readEnvValue(file, key) {
  if (!fs.existsSync(file)) return null;
  const content = fs.readFileSync(file, 'utf-8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    if (trimmed.slice(0, eq).trim() === key) {
      return trimmed.slice(eq + 1).trim().replace(/^"|"$/g, '');
    }
  }
  return null;
}

/**
 * Install + build the moderation guardrail gateway and ensure the RAG backend
 * holds a long-lived service token for calling it. The token is generated once
 * (signed with the moderation layer's JWT_SECRET) and left in place on re-runs.
 */
async function setupModerationLayer(npmCmd) {
  if (!fs.existsSync(path.join(MODERATION_DIR, 'package.json'))) {
    console.log('\n[3/5] Moderation layer not found (moderation-layer/) — skipping.');
    return;
  }

  console.log('\n[3/5] Installing & building moderation guardrail gateway...');
  const modDeps = await runCommand(npmCmd, ['install'], { cwd: MODERATION_DIR });
  if (!modDeps) {
    console.error('Error: Failed to install moderation-layer dependencies.');
    process.exit(1);
  }
  const modBuild = await runCommand(npmCmd, ['run', 'build'], { cwd: MODERATION_DIR });
  if (!modBuild || !fs.existsSync(path.join(MODERATION_DIR, 'dist', 'server.js'))) {
    console.error('Error: Failed to build moderation-layer (dist/server.js missing).');
    process.exit(1);
  }
  console.log('Moderation layer installed and built.');

  // Ensure the moderation layer has its own .env (PORT=3002 etc.).
  const modEnv = path.join(MODERATION_DIR, '.env');
  const modEnvExample = path.join(MODERATION_DIR, '.env.example');
  if (!fs.existsSync(modEnv) && fs.existsSync(modEnvExample)) {
    fs.copyFileSync(modEnvExample, modEnv);
    console.log('Created moderation-layer/.env from its .env.example.');
  }

  // Generate a long-lived service token for the RAG backend, once.
  const existingToken = readEnvValue(ENV_FILE, 'MODERATION_TOKEN');
  if (existingToken) {
    console.log('MODERATION_TOKEN already present in .env — keeping existing token.');
    return;
  }

  console.log('Generating long-lived MODERATION_TOKEN for the RAG backend...');
  const gen = await runCapture(
    npmCmd,
    ['run', '--silent', 'gen:token', '--', '--sub', 'rag-backend', '--roles', 'moderation.user'],
    { cwd: MODERATION_DIR, env: { ...process.env, JWT_EXPIRES_IN: '3650d' } }
  );
  const token = gen.stdout.trim().split(/\r?\n/).filter(Boolean).pop();
  if (!gen.ok || !token || token.split('.').length !== 3) {
    console.error('Warning: Could not generate MODERATION_TOKEN automatically.');
    console.error('  Run `npm run gen:token` inside moderation-layer and add MODERATION_TOKEN to .env manually.');
    if (gen.stderr) console.error('  Detail:', gen.stderr.trim());
    return;
  }

  const line = `MODERATION_TOKEN="${token}"`;
  if (fs.existsSync(ENV_FILE)) {
    const content = fs.readFileSync(ENV_FILE, 'utf-8');
    const sep = content.endsWith('\n') || content.length === 0 ? '' : '\n';
    fs.appendFileSync(ENV_FILE, `${sep}${line}\n`);
  } else {
    fs.writeFileSync(ENV_FILE, `${line}\n`);
  }
  console.log('MODERATION_TOKEN written to .env.');
}

function checkPython(cmd, args = ['-c', 'import sys; raise SystemExit(0 if sys.version_info >= (3, 9) else 1)']) {
  return new Promise((resolve) => {
    const proc = spawn(cmd, args, { stdio: 'ignore', shell: false });
    proc.on('close', (code) => resolve(code === 0));
    proc.on('error', () => resolve(false));
  });
}

async function detectPython() {
  const candidates = isWin ? ['python', 'py', 'python3'] : ['python3', 'python'];
  for (const cmd of candidates) {
    if (await checkPython(cmd)) {
      return cmd;
    }
  }
  return null;
}

async function main() {
  // When this script itself triggers the root `npm install`, npm fires the
  // `postinstall` hook which would re-run this script. Skip that nested run.
  if (process.env.RAG_SETUP_IN_PROGRESS === '1' && isPostinstall) {
    return;
  }

  console.log('==================================================');
  console.log('  RAG Mongo Demo E2E + DeepEval Setup');
  console.log('==================================================');

  // 1. Ensure .env exists
  if (!fs.existsSync(ENV_FILE) && fs.existsSync(ENV_EXAMPLE)) {
    fs.copyFileSync(ENV_EXAMPLE, ENV_FILE);
    console.log('Created .env from .env.example (please verify API keys & MongoDB URI).');
  }

  const npmCmd = isWin ? 'npm.cmd' : 'npm';

  // 2. Install backend (root) node_modules — server/ uses the root package.json
  if (isPostinstall) {
    console.log('\n[1/5] Backend Node.js dependencies already installed by root `npm install`.');
  } else {
    console.log('\n[1/5] Installing backend (root) Node.js dependencies...');
    const backendOk = await runCommand(npmCmd, ['install'], {
      cwd: ROOT_DIR,
      env: { ...process.env, RAG_SETUP_IN_PROGRESS: '1' },
    });
    if (!backendOk) {
      console.error('Error: Failed to install backend Node.js dependencies.');
      process.exit(1);
    }
    console.log('Backend dependencies installed.');
  }

  // 3. Install client node_modules
  if (fs.existsSync(path.join(CLIENT_DIR, 'package.json'))) {
    console.log('\n[2/5] Installing client Node.js dependencies...');
    const clientOk = await runCommand(npmCmd, ['install'], { cwd: CLIENT_DIR });
    if (!clientOk) {
      console.error('Error: Failed to install client Node.js dependencies.');
      process.exit(1);
    }
    console.log('Client dependencies installed.');
  }

  // 3b. Install + build the moderation guardrail gateway and provision its token.
  await setupModerationLayer(npmCmd);

  // 4. Setup Python virtual environment (.venv)
  console.log('\n[4/5] Setting up Python virtual environment (.venv)...');
  const systemPython = await detectPython();
  if (!systemPython) {
    console.error('Error: Python 3.9+ was not found in PATH.');
    console.error('Please install Python and ensure it is added to your PATH.');
    process.exit(1);
  }
  console.log(`Found system Python: ${systemPython}`);

  let venvPython = getVenvPython();
  if (!fs.existsSync(venvPython)) {
    console.log(`Creating virtual environment at ${VENV_DIR}...`);
    const venvOk = await runCommand(systemPython, ['-m', 'venv', VENV_DIR], { cwd: ROOT_DIR });
    if (!venvOk || !fs.existsSync(venvPython)) {
      console.error('Error: Failed to create Python virtual environment.');
      process.exit(1);
    }
    console.log('Python virtual environment created.');
  } else {
    console.log(`Using existing virtual environment: ${venvPython}`);
  }

  // 5. Install Python dependencies from requirements.txt
  console.log('\n[5/5] Installing Python DeepEval dependencies from requirements.txt...');
  if (!fs.existsSync(REQ_FILE)) {
    console.error(`Error: ${REQ_FILE} not found.`);
    process.exit(1);
  }

  const pipOk = await runCommand(
    venvPython,
    ['-m', 'pip', 'install', '-r', REQ_FILE],
    { cwd: ROOT_DIR }
  );

  if (!pipOk) {
    console.error('Error: Failed to install Python dependencies into .venv.');
    process.exit(1);
  }

  // 6. Verify core imports
  const verifyOk = await runCommand(
    venvPython,
    ['-c', 'import fastapi, uvicorn, pydantic, dotenv, openai, deepeval; print("Verified DeepEval", deepeval.__version__)'],
    { cwd: ROOT_DIR }
  );

  if (!verifyOk) {
    console.error('Error: Python dependency verification failed.');
    process.exit(1);
  }

  console.log('\n==================================================');
  console.log('  Setup complete! Run `npm start` to launch all services.');
  console.log('==================================================');
}

main().catch((err) => {
  console.error('Setup failed:', err);
  process.exit(1);
});
