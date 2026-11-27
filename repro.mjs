import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const projectRoot = import.meta.dirname;
const biome = join(projectRoot, 'node_modules', '.bin', 'biome');
const server = spawn(biome, ['lsp-proxy'], {
  cwd: projectRoot,
  stdio: ['pipe', 'pipe', 'inherit'],
});

let buffer = Buffer.alloc(0);
let nextId = 1;
let scans = 0;
const pending = new Map();

const send = (message) => {
  const body = JSON.stringify({ jsonrpc: '2.0', ...message });
  server.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
};
const request = (method, params) => {
  const id = nextId++;
  send({ id, method, params });
  return new Promise((resolve) => pending.set(id, resolve));
};
const notify = (method, params) => send({ method, params });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const uri = (path) => pathToFileURL(join(projectRoot, path)).href;

const handle = (message) => {
  if (message.method !== undefined && message.id !== undefined) {
    const result =
      message.method === 'workspace/configuration'
        ? message.params.items.map(() => null)
        : null;
    send({ id: message.id, result });
    return;
  }
  if (message.method === '$/progress' && message.params.value?.kind === 'begin') {
    scans += 1;
  }
  if (message.id !== undefined && pending.has(message.id)) {
    pending.get(message.id)(message.result);
    pending.delete(message.id);
  }
};

server.stdout.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const headerEnd = buffer.indexOf('\r\n\r\n');
    if (headerEnd < 0) return;
    const length = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, headerEnd).toString())[1]);
    const bodyStart = headerEnd + 4;
    if (buffer.length < bodyStart + length) return;
    handle(JSON.parse(buffer.subarray(bodyStart, bodyStart + length).toString()));
    buffer = buffer.subarray(bodyStart + length);
  }
});

// Saves the file unchanged and sends the notification an editor sends on save.
const saveAndNotify = async (path, times) => {
  const before = scans;
  for (let i = 0; i < times; i++) {
    writeFileSync(join(projectRoot, path), readFileSync(join(projectRoot, path)));
    notify('workspace/didChangeWatchedFiles', { changes: [{ uri: uri(path), type: 2 }] });
    await wait(2000);
  }
  return scans - before;
};

try {
  await request('initialize', {
    processId: process.pid,
    rootUri: uri('.'),
    workspaceFolders: [{ uri: uri('.'), name: 'repro' }],
    capabilities: {
      window: { workDoneProgress: true },
      workspace: {
        configuration: true,
        workspaceFolders: true,
        didChangeWatchedFiles: { dynamicRegistration: true },
      },
    },
  });
  notify('initialized', {});
  await wait(3000);
  console.log(`Initial project scans: ${scans}`);

  const ignoredScans = await saveAndNotify('ignored/worktree/biome.json', 3);
  console.log(
    `Project scans after 3 notifications for ignored/worktree/biome.json: ${ignoredScans} (expected 0)`,
  );

  const rootScans = await saveAndNotify('biome.json', 1);
  console.log(`Project scans after 1 notification for biome.json: ${rootScans} (expected 1)`);

  await request('shutdown', null);
  notify('exit', null);
} finally {
  server.kill();
  execFileSync(biome, ['stop'], { cwd: projectRoot, stdio: 'ignore' });
}
