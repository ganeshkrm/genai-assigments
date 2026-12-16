import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const BACKUPS_DIR = path.join(ROOT_DIR, 'backups');
const PROJECT_NAME = path.basename(ROOT_DIR);

const isWin = process.platform === 'win32';
const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has('--dry-run');
const CLEAN_ONLY = args.has('--clean-only');
const INCLUDE_ENV = args.has('--include-env');

const TOP_LEVEL_CLEAN_DIRS = [
  'node_modules',
  path.join('client', 'node_modules'),
  '.venv',
  'venv',
  '.deepeval',
  path.join('client', 'build'),
  'dist',
  'coverage',
  'backups',
];

const TOP_LEVEL_CLEAN_FILES = [
  '.pids.json',
  path.join('uploads', '.jobs_state.json'),
];

const RECURSIVE_CACHE_DIRS = new Set([
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.vite',
  '.turbo',
  '.cache',
]);

const RECURSIVE_TEMP_PATTERNS = [
  /\.py[cod]$/i,
  /\.log$/i,
  /^npm-debug\.log/i,
  /^yarn-(debug|error)\.log/i,
  /^temp-.*\.js$/i,
  /^\.DS_Store$/,
  /^Thumbs\.db$/i,
];

function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

function isTempFileName(name) {
  return RECURSIVE_TEMP_PATTERNS.some((re) => re.test(name));
}

function collectRecursiveTargets(dir, foundDirs = [], foundFiles = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return { foundDirs, foundFiles };
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    const relPath = path.relative(ROOT_DIR, fullPath);

    if (entry.isDirectory()) {
      if (
        entry.name === '.git' ||
        TOP_LEVEL_CLEAN_DIRS.includes(relPath)
      ) {
        continue;
      }
      if (RECURSIVE_CACHE_DIRS.has(entry.name)) {
        foundDirs.push(fullPath);
      } else {
        collectRecursiveTargets(fullPath, foundDirs, foundFiles);
      }
    } else if (entry.isFile() && isTempFileName(entry.name)) {
      foundFiles.push(fullPath);
    }
  }

  return { foundDirs, foundFiles };
}

function removeTarget(targetPath, label) {
  if (!fs.existsSync(targetPath)) return false;
  if (DRY_RUN) {
    console.log(`  [dry-run] Would delete ${label}: ${path.relative(ROOT_DIR, targetPath)}`);
    return true;
  }
  fs.rmSync(targetPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  console.log(`  Deleted ${label}: ${path.relative(ROOT_DIR, targetPath)}`);
  return true;
}

function stopRunningServices() {
  const stopScript = path.join(__dirname, 'stop.js');
  if (!fs.existsSync(stopScript) || DRY_RUN) return;
  console.log('[1/3] Stopping any running services before cleanup...');
  spawnSync(process.execPath, [stopScript], { cwd: ROOT_DIR, stdio: 'inherit' });
}

function cleanProject() {
  console.log('\n[2/3] Cleaning node_modules, Python venv/caches, builds, old backups, and temp files...');
  let removedCount = 0;

  for (const rel of TOP_LEVEL_CLEAN_DIRS) {
    if (removeTarget(path.join(ROOT_DIR, rel), 'directory')) {
      removedCount++;
    }
  }

  for (const rel of TOP_LEVEL_CLEAN_FILES) {
    if (removeTarget(path.join(ROOT_DIR, rel), 'file')) {
      removedCount++;
    }
  }

  const { foundDirs, foundFiles } = collectRecursiveTargets(ROOT_DIR);
  for (const d of foundDirs) {
    if (removeTarget(d, 'cache directory')) removedCount++;
  }
  for (const f of foundFiles) {
    if (removeTarget(f, 'temp/cache file')) removedCount++;
  }

  if (removedCount === 0) {
    console.log('  Workspace is already clean.');
  } else {
    console.log(`  Cleaned ${removedCount} item(s).`);
  }
}

function copyCleanTree(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const relPath = path.relative(ROOT_DIR, srcPath);

    if (entry.name === '.git' || relPath === 'backups') continue;
    if (!INCLUDE_ENV && relPath === '.env') continue;

    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyCleanTree(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function createBackupZip() {
  const archiveBase = `${PROJECT_NAME}-team-${formatTimestamp()}`;
  const zipPath = path.join(BACKUPS_DIR, `${archiveBase}.zip`);

  console.log('\n[3/3] Creating clean team backup archive...');
  if (DRY_RUN) {
    console.log(`  [dry-run] Would create archive at: ${path.relative(ROOT_DIR, zipPath)}`);
    console.log(`  [dry-run] Excluded from archive: .git, backups${INCLUDE_ENV ? '' : ', .env (use --include-env to include)'}`);
    return;
  }

  const tempParent = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-mongo-backup-'));
  const stagingDir = path.join(tempParent, PROJECT_NAME);

  try {
    copyCleanTree(ROOT_DIR, stagingDir);
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });

    let finalArchivePath = zipPath;

    if (isWin) {
      const escapedSrc = stagingDir.replace(/'/g, "''");
      const escapedDst = zipPath.replace(/'/g, "''");
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `Compress-Archive -Path '${escapedSrc}' -DestinationPath '${escapedDst}' -Force`,
        ],
        { stdio: 'inherit' }
      );
    } else {
      const zipCheck = spawnSync('zip', ['-v'], { stdio: 'ignore' });
      if (zipCheck.status === 0) {
        execFileSync('zip', ['-r', '-q', zipPath, PROJECT_NAME], {
          cwd: tempParent,
          stdio: 'inherit',
        });
      } else {
        finalArchivePath = path.join(BACKUPS_DIR, `${archiveBase}.tar.gz`);
        execFileSync('tar', ['-czf', finalArchivePath, PROJECT_NAME], {
          cwd: tempParent,
          stdio: 'inherit',
        });
      }
    }

    const sizeMB = (fs.statSync(finalArchivePath).size / (1024 * 1024)).toFixed(2);
    console.log(`  Backup created: ${finalArchivePath} (${sizeMB} MB)`);
    if (!INCLUDE_ENV) {
      console.log('  Note: .env was kept locally and excluded from the team zip (.env.example is included).');
      console.log('        Pass --include-env if you want to bundle .env inside the zip.');
    }
  } finally {
    fs.rmSync(tempParent, { recursive: true, force: true });
  }
}

function main() {
  console.log('==================================================');
  console.log('  RAG Mongo Demo + DeepEval Clean & Backup');
  if (DRY_RUN) console.log('  MODE: DRY RUN (no files will be modified)');
  console.log('==================================================');

  stopRunningServices();
  cleanProject();

  if (!CLEAN_ONLY) {
    createBackupZip();
  }

  console.log('\n==================================================');
  console.log(CLEAN_ONLY ? '  Cleanup complete!' : '  Cleanup & Backup complete! Ready to share with team.');
  console.log('==================================================');
}

main();
