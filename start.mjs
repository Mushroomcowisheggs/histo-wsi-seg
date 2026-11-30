#!/usr/bin/env node
/**
 * Zero-dependency Node.js launcher for histo-wsi-seg.
 *
 * Usage:
 *   npm start
 *   npm run dev
 *   node start.mjs --port 7890 --host 127.0.0.1 --no-browser
 *   node start.mjs --python "C:\\path\\to\\python.exe"
 *   node start.mjs --check
 */

import * as childProcess from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import * as url from 'node:url';

const __filename = url.fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CONFIG_PATH = path.join(__dirname, 'config.yaml');

function readSimpleYamlDefaults(filePath) {
  const defaults = {
    host: '127.0.0.1',
    port: '7890',
    python: 'python',
  };
  if (!fs.existsSync(filePath)) return defaults;

  const text = fs.readFileSync(filePath, 'utf-8');
  let section = '';
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '');
    if (!line.trim()) continue;
    if (!/^\s/.test(line) && line.includes(':')) {
      section = line.split(':')[0].trim();
      continue;
    }
    const match = line.match(/^\s+([A-Za-z0-9_]+)\s*:\s*(.+?)\s*$/);
    if (!match) continue;
    const [, key, rawVal] = match;
    const val = rawVal.replace(/^["']|["']$/g, '');
    if (section === 'server' && key === 'host') defaults.host = val;
    if (section === 'server' && key === 'port') defaults.port = val;
    if (section === 'engines' && key === 'python_executable') defaults.python = val;
  }
  return defaults;
}

function parseArgs(argv) {
  const defaults = readSimpleYamlDefaults(CONFIG_PATH);
  const opts = {
    host: defaults.host,
    port: defaults.port,
    python: process.env.HISTO_WSI_PYTHON || defaults.python,
    noBrowser: false,
    reload: false,
    check: false,
    help: false,
    extra: [],
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--no-browser') {
      opts.noBrowser = true;
    } else if (arg === '--reload') {
      opts.reload = true;
    } else if (arg === '--check') {
      opts.check = true;
    } else if (arg === '--host' && i + 1 < argv.length) {
      opts.host = argv[++i];
    } else if (arg === '--port' && i + 1 < argv.length) {
      opts.port = argv[++i];
    } else if (arg === '--python' && i + 1 < argv.length) {
      opts.python = argv[++i];
    } else {
      opts.extra.push(arg);
    }
  }
  return opts;
}

function printHelp() {
  console.log(`histo-wsi-seg — Node.js Launcher

Usage:
  npm start [-- --port 7890 --host 127.0.0.1 --no-browser]
  npm run dev
  npm run check
  node start.mjs [options]

Options:
  --host <host>      Bind host (default from config.yaml)
  --port <port>      Bind port (default from config.yaml)
  --python <path>    Python executable (or env HISTO_WSI_PYTHON)
  --reload           Enable uvicorn auto-reload
  --no-browser       Do not auto-open browser
  --check            Syntax-check frontend JS & backend Python files and exit
  -h, --help         Show this help message
`);
}

function runChecks(pythonExe) {
  const jsDir = path.join(__dirname, 'frontend', 'js');
  const jsFiles = fs
    .readdirSync(jsDir)
    .filter((f) => f.endsWith('.js'))
    .map((f) => path.join(jsDir, f));

  for (const f of jsFiles) {
    const res = childProcess.spawnSync(process.execPath, ['--check', f], { stdio: 'inherit' });
    if (res.status !== 0) process.exit(res.status ?? 1);
  }
  console.log(`[check] JS syntax OK (${jsFiles.length} files)`);

  const pyRes = childProcess.spawnSync(
    pythonExe,
    ['-m', 'compileall', '-q', path.join(__dirname, 'app.py'), path.join(__dirname, 'backend')],
    { stdio: 'inherit' },
  );
  if (pyRes.status !== 0) process.exit(pyRes.status ?? 1);
  console.log('[check] Python compileall OK');
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }
  if (opts.check) {
    runChecks(opts.python);
    return;
  }

  const pyArgs = [
    path.join(__dirname, 'app.py'),
    '--host',
    String(opts.host),
    '--port',
    String(opts.port),
  ];
  if (opts.noBrowser) pyArgs.push('--no-browser');
  if (opts.reload) pyArgs.push('--reload');
  if (opts.extra.length > 0) pyArgs.push(...opts.extra);

  console.log(`[histo-wsi-seg] Launching via Node (${process.version})`);
  console.log(`[histo-wsi-seg] Python: ${opts.python}`);
  console.log(`[histo-wsi-seg] URL:    http://${opts.host}:${opts.port}/`);

  const pyPath = process.env.PYTHONPATH
    ? `${__dirname}${path.delimiter}${process.env.PYTHONPATH}`
    : __dirname;

  const child = childProcess.spawn(opts.python, pyArgs, {
    cwd: __dirname,
    stdio: 'inherit',
    env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONPATH: pyPath },
  });

  const forwardSignal = (signal) => {
    if (!child.killed) {
      child.kill(signal);
    }
  };
  process.on('SIGINT', () => forwardSignal('SIGINT'));
  process.on('SIGTERM', () => forwardSignal('SIGTERM'));

  child.on('error', (err) => {
    console.error(`[histo-wsi-seg] Failed to start Python backend (${opts.python}):`, err.message);
    process.exit(1);
  });

  child.on('exit', (code, signal) => {
    if (signal) {
      process.exit(1);
    }
    process.exit(code ?? 0);
  });
}

main();
