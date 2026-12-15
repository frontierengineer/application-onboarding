import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ExecuteOptions } from '../../application';
import { demoFiles, findRepositories, fromWindows, makeDemo } from '../src/host/repositories.ts';
import { installation, words } from './installation.ts';

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: '/nowhere' } }).trim();

test('the demo repository is new each time, never one that is there, with one commit that names no one, and nothing left to commit', async () => {
  const self = installation();
  mkdirSync(join(self.home, 'frontier-demo'));
  writeFileSync(join(self.home, 'frontier-demo', 'mine.txt'), 'mine');
  const made = await makeDemo(self.context, {});
  assert.deepEqual(made, { workerId: 'w1', workerTitle: 'Study computer', path: join(self.home, 'frontier-demo-2'), demo: true });
  const path = join(self.home, 'frontier-demo-2');
  for (const [file, content] of Object.entries(demoFiles)) assert.equal(readFileSync(join(path, file), 'utf8'), content);
  assert.equal(git(path, 'log', '--format=%an <%ae> %s'), 'Frontier demo <demo@localhost> A small page to try an agent on');
  assert.equal(git(path, 'status', '--porcelain', '-b'), '## main');
  assert.throws(() => git(path, 'config', '--local', 'user.name'), 'no identity is left behind');
  assert.equal(((await makeDemo(self.context, {})) as { path: string }).path, join(self.home, 'frontier-demo-3'));
  assert.equal(readFileSync(join(self.home, 'frontier-demo', 'mine.txt'), 'utf8'), 'mine');
});

test('a worker with no git says so, and a Mac without its developer tools is never made to open their installer', async () => {
  for (const mac of [false, true]) {
    const self = installation();
    const ran: string[] = [];
    self.context.workers.execute = async (_worker: string, options: ExecuteOptions) => {
      ran.push(options.command);
      return options.command === 'xcode-select' && mac ? { ok: true, value: { stdout: '', stderr: 'no developer tools', exitCode: 2 } } : { ok: false, message: 'ENOENT', retriable: false };
    };
    assert.deepEqual(await makeDemo(self.context, {}), { ok: false, message: words['demo.no_git']?.replace('{worker}', 'Study computer'), retriable: false });
    assert.deepEqual(ran, mac ? ['xcode-select'] : ['xcode-select', 'git']);
  }
});

test('repositories are found under the home directory, the one worked in last first, and not in hidden, installed or deep places', async () => {
  const self = installation();
  const repository = (path: string, at: number): void => {
    mkdirSync(join(self.home, path, '.git'), { recursive: true });
    writeFileSync(join(self.home, path, '.git', 'index'), '');
    utimesSync(join(self.home, path, '.git', 'index'), at, at);
  };
  repository('code/older one', 1000);
  repository('newer', 2000);
  repository('code/a/b', 1500);
  for (const left of ['.cache/x', 'code/node_modules/y', 'a/b/c/d/too-deep']) repository(left, 9000);
  const found = (await findRepositories(self.context)) as { repositories: { name: string; path: string }[]; skipped: boolean; problems: string[] };
  assert.deepEqual(found.repositories.map(({ path }) => path.slice(self.home.length + 1)), ['newer', 'code/a/b', 'code/older one']);
  assert.deepEqual([found.skipped, found.problems], [false, []]);
});

test('a worker that cannot be looked through says why, beside what the others have', async () => {
  const self = installation();
  self.context.workers.execute = async () => ({ ok: false, message: 'The worker is not connected.', retriable: true });
  assert.deepEqual(await findRepositories(self.context), { repositories: [], skipped: false, problems: ['Study computer could not be looked through: The worker is not connected.'] });
});

test("on Windows what its own listing names is read the same way", async () => {
  const listed = ['', 'C:\\Users\\Ada\\source\\repos\\engine\\.git', 'C:\\Users\\Ada\\AppData\\Local\\x\\.git', 'C:\\Users\\Ada\\app\\node_modules\\y\\.git', 'C:\\Users\\Ada\\.cargo\\z\\.git', 'C:\\Users\\Ada\\a\\b\\c\\d\\e\\.git', ''].join('\r\n');
  assert.deepEqual(fromWindows(listed, 'C:\\Users\\Ada'), [{ at: 0, path: 'C:\\Users\\Ada\\source\\repos\\engine' }]);
  const self = installation();
  self.context.workers.execute = async (_worker: string, options: ExecuteOptions) => (options.command === 'sh'
    ? { ok: true, value: { stdout: 'MINGW64_NT-10.0\n', stderr: '', exitCode: 0 } }
    : { ok: true, value: { stdout: `C:\\Users\\Ada${listed}`, stderr: '', exitCode: 0 } });
  const found = (await findRepositories(self.context)) as { repositories: { name: string }[] };
  assert.deepEqual(found.repositories.map(({ name }) => name), ['engine']);
});
