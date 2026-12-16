import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PIDS_FILE = path.join(ROOT_DIR, '.pids.json');
const ENV_FILE = path.join(ROOT_DIR, '.env');

const isWin = process.platform === 'win32';

function loadEnvPorts() {
  let serverPort = 3001;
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
      if (key === 'PORT' && /^\d+$/.test(val)) serverPort = Number(val);
      if (key === 'DEEPEVAL_PORT' && /^\d+$/.test(val)) deepevalPort = Number(val);
      if (key === 'MODERATION_PORT' && /^\d+$/.test(val)) moderationPort = Number(val);
    }
  }
  return [3000, serverPort, deepevalPort, moderationPort];
}

function killPidTree(pid, label) {
  if (!pid || pid === process.pid || pid === process.ppid) return false;
  try {
    if (isWin) {
      execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' });
    } else {
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        try {
          process.kill(pid, 'SIGTERM');
        } catch {
          process.kill(pid, 'SIGKILL');
        }
      }
    }
    console.log(`Stopped ${label} (PID ${pid})`);
    return true;
  } catch {
    return false;
  }
}

function findListeningPidsByPortsWindows(ports) {
  const found = new Map();
  try {
    const out = execSync('netstat -ano -p TCP', { encoding: 'utf-8' });
    for (const line of out.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('TCP')) continue;
      const parts = trimmed.split(/\s+/);
      if (parts.length < 5) continue;
      const localAddr = parts[1];
      const state = parts[3];
      const pid = Number(parts[4]);
      if (state !== 'LISTENING' || !pid) continue;
      const portMatch = localAddr.match(/:(\d+)$/);
      if (portMatch && ports.includes(Number(portMatch[1]))) {
        found.set(pid, `port ${portMatch[1]}`);
      }
    }
  } catch {
    // ignore netstat errors
  }
  return found;
}

function findProjectPidsWindows() {
  const found = new Map();
  try {
    const escapedRoot = ROOT_DIR.replace(/'/g, "''");
    const psCmd = `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne ${process.pid} -and $_.CommandLine -and ($_.CommandLine -like '*${escapedRoot}*' -or $_.CommandLine -like '*deepeval_server.py*') -and ($_.CommandLine -like '*server/index.js*' -or $_.CommandLine -like '*server\\index.js*' -or $_.CommandLine -like '*deepeval_server.py*' -or $_.CommandLine -like '*vite*' -or $_.CommandLine -like '*scripts\\start.js*' -or $_.CommandLine -like '*scripts/start.js*') } | Select-Object ProcessId, Name | ConvertTo-Json -Compress`;
    const out = execSync(`powershell -NoProfile -Command "${psCmd}"`, { encoding: 'utf-8' }).trim();
    if (!out) return found;
    const parsed = JSON.parse(out);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of list) {
      if (item && item.ProcessId) {
        found.set(Number(item.ProcessId), item.Name || 'project process');
      }
    }
  } catch {
    // ignore PowerShell query errors
  }
  return found;
}

function findListeningPidsByPortsUnix(ports) {
  const found = new Map();
  for (const port of ports) {
    try {
      const out = execSync(`lsof -nP -tiTCP:${port} -sTCP:LISTEN`, {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      for (const line of out.split(/\r?\n/)) {
        const pid = Number(line.trim());
        if (pid) found.set(pid, `port ${port}`);
      }
    } catch {
      // port not listening
    }
  }
  return found;
}

function main() {
  console.log('Stopping all RAG Mongo Demo E2E services (Client, Server, DeepEval, Moderation)...');
  let stoppedCount = 0;
  const handledPids = new Set([process.pid, process.ppid]);

  // 1. Stop processes tracked in .pids.json
  if (fs.existsSync(PIDS_FILE)) {
    try {
      const data = JSON.parse(fs.readFileSync(PIDS_FILE, 'utf-8'));
      for (const proc of data.processes || []) {
        if (proc.pid && !handledPids.has(proc.pid)) {
          if (killPidTree(proc.pid, proc.name || 'tracked process')) {
            stoppedCount++;
          }
          handledPids.add(proc.pid);
        }
      }
    } catch {
      // ignore malformed pids file
    }
    try {
      fs.unlinkSync(PIDS_FILE);
    } catch {
      // ignore
    }
  }

  // 2. Stop any processes listening on ports 3000, 3001, 8000, 3002 (started in any terminal)
  const ports = loadEnvPorts();
  const portPids = isWin
    ? findListeningPidsByPortsWindows(ports)
    : findListeningPidsByPortsUnix(ports);

  for (const [pid, label] of portPids.entries()) {
    if (!handledPids.has(pid)) {
      if (killPidTree(pid, label)) {
        stoppedCount++;
      }
      handledPids.add(pid);
    }
  }

  // 3. Stop any matching project worker processes (e.g. parent watch wrappers)
  if (isWin) {
    const projectPids = findProjectPidsWindows();
    for (const [pid, label] of projectPids.entries()) {
      if (!handledPids.has(pid)) {
        if (killPidTree(pid, label)) {
          stoppedCount++;
        }
        handledPids.add(pid);
      }
    }
  }

  if (stoppedCount === 0) {
    console.log('No running Client, Server, DeepEval, or Moderation processes were found.');
  } else {
    console.log(`Successfully stopped ${stoppedCount} process(es).`);
  }
}

main();
