import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import type { ExecuteOptions } from '../../application';
import { addProject, demoFiles, demoMessage, findRepositories, fromWindows, makeDemo, tarOf } from '../src/host/repositories.ts';
import { git, installation, words } from './installation.ts';

const said = (token: string, values: Record<string, string>): string => Object.entries(values).reduce((text, [key, value]) => text.replace(`{${key}}`, value), words[token] ?? token);

test('the demo repository is a new directory each time, never one that is there, made and committed by Frontier and added as a project, and nothing here runs git', async () => {
  const self = installation();
  mkdirSync(join(self.home, 'frontier-demo'));
  writeFileSync(join(self.home, 'frontier-demo', 'mine.txt'), 'mine');
  const made = await makeDemo(self.context, {});
  const path = join(self.home, 'frontier-demo-2');
  assert.deepEqual(made, { id: 'p1', workerId: 'w1', workerTitle: 'Study computer', directory: path, name: 'frontier-demo-2', demo: true, initialized: false, already: false });
  assert.deepEqual(self.asked, [`create ${JSON.stringify({ kind: 'new', parent: self.home, name: 'frontier-demo-2' })}`, `commit p1-checkout ${demoMessage}`]);
  for (const [file, content] of Object.entries(demoFiles)) assert.equal(readFileSync(join(path, file), 'utf8'), content);
  assert.equal(git(path, 'log', '--format=%s'), demoMessage);
  assert.equal(git(path, 'status', '--porcelain'), '', 'nothing is left to commit');
  assert.deepEqual(self.executed.map((ran) => ran.command), ['sh', 'tar'], 'git is never run through the worker');
  assert.equal(((await makeDemo(self.context, {})) as { directory: string }).directory, join(self.home, 'frontier-demo-3'));
  assert.equal(readFileSync(join(self.home, 'frontier-demo', 'mine.txt'), 'utf8'), 'mine');
});

test('a demo Frontier would not make says why, and one whose page was not committed says it is there, to be finished or removed', async () => {
  const self = installation();
  self.context.workers.execute = async () => ({ ok: false, unavailable: true, message: 'The worker is offline.' });
  assert.deepEqual(await makeDemo(self.context, {}), { ok: false, unavailable: true, message: said('demo.failed', { worker: 'Study computer', reason: 'The worker is offline.' }) });
  assert.deepEqual(self.projects, []);

  const other = installation();
  other.committing = { ok: false, retriable: true, message: 'Author identity unknown.' };
  const uncommitted = await makeDemo(other.context, {});
  const path = join(other.home, 'frontier-demo');
  assert.deepEqual(uncommitted, { ok: false, retriable: false, message: said('demo.uncommitted', { worker: 'Study computer', path, reason: 'Author identity unknown.' }) }, 'its page is there, not committed');
  assert.deepEqual(other.projects.map((project) => project.directory), [path], 'the project made is still known');
  for (const file of Object.keys(demoFiles)) assert.equal(readFileSync(join(path, file), 'utf8'), demoFiles[file]);

  const unwritten = installation();
  const execute = unwritten.context.workers.execute;
  unwritten.context.workers.execute = async (worker: string, options: ExecuteOptions) => (options.command === 'tar' ? { ok: true, value: { stdout: '', stderr: 'tar: cannot write\n', exitCode: 2 } } : execute(worker, options));
  assert.deepEqual(await makeDemo(unwritten.context, {}), { ok: false, retriable: false, message: said('demo.unfinished', { worker: 'Study computer', path: join(unwritten.home, 'frontier-demo'), reason: 'tar: cannot write' }) }, 'a page not put in it says so');
});

test('the tar archive holds each file with its bytes, as tar reads it', () => {
  const into = mkdtempSync(join(tmpdir(), 'onboarding-tar-'));
  const files = { 'a.txt': 'one\n', 'long.txt': 'x'.repeat(700), 'empty.txt': '' };
  execFileSync('tar', ['-x', '-f', '-'], { cwd: into, input: tarOf(files, Date.UTC(2026, 0, 2)) });
  for (const [file, content] of Object.entries(files)) assert.equal(readFileSync(join(into, file), 'utf8'), content);
  assert.equal(tarOf(files, 0).length % 512, 0);
});

test('a repository chosen is told by Frontier for what it is and added as a project, and one that is a project already is only named', async () => {
  const self = installation();
  const path = join(self.home, 'code', 'site');
  mkdirSync(path, { recursive: true });
  git(path, 'init', '-q', '-b', 'main');
  const first = await addProject(self.context, { workerId: 'w1', directory: path });
  assert.deepEqual(first, { outcome: 'added', project: { id: 'p1', workerId: 'w1', workerTitle: 'Study computer', directory: path, name: 'site', demo: false, initialized: false, already: false } });
  const again = await addProject(self.context, { workerId: 'w1', directory: path });
  assert.deepEqual(again, { outcome: 'added', project: { id: 'p1', workerId: 'w1', workerTitle: 'Study computer', directory: path, name: 'site', demo: false, initialized: false, already: true } });
  assert.deepEqual(self.asked, [`readRepository w1 ${path}`, `create ${JSON.stringify({ kind: 'repository', directory: path })}`, `readRepository w1 ${path}`, 'get p1']);
  assert.deepEqual(self.executed, [], 'nothing runs on the worker but what Frontier runs');
});

test('a folder that is no repository is made one only when the person says so, and one inside a repository offers that repository instead', async () => {
  const self = installation();
  const plain = join(self.home, 'notes');
  mkdirSync(plain);
  writeFileSync(join(plain, 'todo.md'), 'milk');
  assert.deepEqual(await addProject(self.context, { workerId: 'w1', directory: plain }), { outcome: 'notRepository', workerId: 'w1', directory: plain });
  assert.deepEqual(self.projects, [], 'nothing is made unasked');
  const made = await addProject(self.context, { workerId: 'w1', directory: plain, initialize: true });
  assert.deepEqual(made, { outcome: 'added', project: { id: 'p1', workerId: 'w1', workerTitle: 'Study computer', directory: plain, name: 'notes', demo: false, initialized: true, already: false } });
  assert.equal(self.asked.at(-1), `create ${JSON.stringify({ kind: 'initialize', directory: plain })}`);
  assert.equal(readFileSync(join(plain, 'todo.md'), 'utf8'), 'milk');

  const inner = join(plain, 'drafts');
  mkdirSync(inner);
  const before = self.asked.length;
  assert.deepEqual(await addProject(self.context, { workerId: 'w1', directory: inner }), { outcome: 'inside', workerId: 'w1', directory: inner, top: plain, project: 'notes' }, 'a top that is a project already is named as that project');
  assert.deepEqual(self.asked.slice(before), [`readRepository w1 ${inner}`, `readRepository w1 ${plain}`, 'get p1'], 'the top is read as Frontier reads it, and its project taken by the id it names');
  const site = join(self.home, 'site');
  mkdirSync(join(site, 'docs'), { recursive: true });
  git(site, 'init', '-q', '-b', 'main');
  assert.deepEqual(await addProject(self.context, { workerId: 'w1', directory: join(site, 'docs') }), { outcome: 'inside', workerId: 'w1', directory: join(site, 'docs'), top: site, project: null });
  self.context.projects.list = async () => ({ ok: false, message: 'Projects could not be read.', retriable: true });
  assert.deepEqual(await addProject(self.context, { workerId: 'w1', directory: inner }), { outcome: 'inside', workerId: 'w1', directory: inner, top: plain, project: 'notes' }, 'the list of Projects is not what names it');
  self.context.projects.get = async () => ({ ok: false, message: 'Projects could not be read.', retriable: true });
  assert.deepEqual(await addProject(self.context, { workerId: 'w1', directory: inner }), { outcome: 'inside', workerId: 'w1', directory: inner, top: plain, project: null }, 'where its project cannot be read, the top is named no project');
  const reading = self.reading;
  self.reading = (directory) => (directory === plain ? { ok: false, unavailable: true, message: 'The worker is offline.' } : reading?.(directory));
  assert.deepEqual(await addProject(self.context, { workerId: 'w1', directory: inner }), { outcome: 'inside', workerId: 'w1', directory: inner, top: plain, project: null }, 'where the top cannot be read, it is named no project');
});

test('what Frontier refuses, and a worker it cannot reach, are said with the folder, keeping the kind of answer, and nothing is added', async () => {
  const self = installation();
  const missing = join(self.home, 'gone');
  assert.deepEqual(await addProject(self.context, { workerId: 'w1', directory: missing }), {
    ok: false, retriable: false, field: 'directory', message: said('add.failed', { path: missing, worker: 'Study computer', reason: `${missing} is not there.` }),
  });
  self.reading = () => ({ ok: false, unavailable: true, message: 'The worker is offline.' });
  assert.deepEqual(await addProject(self.context, { workerId: 'w1', directory: '~/site' }), { ok: false, unavailable: true, message: said('add.failed', { path: '~/site', worker: 'Study computer', reason: 'The worker is offline.' }) });
  assert.deepEqual(await addProject(self.context, { workerId: 'w9', directory: '~/site' }), { ok: false, retriable: false, field: 'workerId', message: 'No worker has that id.' });
  assert.equal((await addProject(self.context, { workerId: 'w1' }) as { field?: string }).field, 'directory');
  assert.deepEqual(self.projects, []);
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
  assert.deepEqual(self.executed.map((ran) => ran.command), ['sh', 'sh'], 'looking runs no git');
});

test('a repository that is a project already is found named as that project, after the others, and one Frontier cannot list leaves them unnamed', async () => {
  const self = installation();
  for (const [path, at] of [['site', 3000], ['blog', 2000], ['notes', 1000]] as const) {
    mkdirSync(join(self.home, path, '.git'), { recursive: true });
    writeFileSync(join(self.home, path, '.git', 'index'), '');
    utimesSync(join(self.home, path, '.git', 'index'), at, at);
  }
  const project = (id: string, name: string, workerId: string, path: string) => ({ id, name, workerId, directory: join(self.home, path), base: 'main', setupCommands: [], teardownCommands: [], runCommands: [], sparsePaths: [], problem: null, workspaces: [] });
  self.projects.push(project('p1', 'My site', 'w1', 'site'), project('p2', 'notes', 'w2', 'notes'));
  const found = (await findRepositories(self.context)) as { repositories: { name: string; project: string | null }[] };
  assert.deepEqual(found.repositories.map(({ name, project }) => [name, project]), [['blog', null], ['notes', null], ['site', 'My site']], 'a project on another worker at the same path is not this one');
  self.context.projects.list = async () => ({ ok: false, message: 'Projects could not be read.', retriable: true });
  const unlisted = (await findRepositories(self.context)) as { repositories: { name: string; project: string | null }[]; problems: string[] };
  assert.deepEqual([unlisted.repositories.map(({ name, project }) => [name, project]), unlisted.problems], [[['site', null], ['blog', null], ['notes', null]], []]);
});

test('a worker that cannot be looked through says why, beside what the others have', async () => {
  const self = installation();
  self.context.workers.execute = async () => ({ ok: false, message: 'The worker is not connected.', retriable: true });
  assert.deepEqual(await findRepositories(self.context), { repositories: [], skipped: false, problems: ['Study computer could not be looked through: The worker is not connected.'] });
});

test('on Windows what its own listing names is read the same way, and the demo is made in the home its own shell names', async () => {
  const listed = ['', 'C:\\Users\\Ada\\source\\repos\\engine\\.git', 'C:\\Users\\Ada\\AppData\\Local\\x\\.git', 'C:\\Users\\Ada\\app\\node_modules\\y\\.git', 'C:\\Users\\Ada\\.cargo\\z\\.git', 'C:\\Users\\Ada\\a\\b\\c\\d\\e\\.git', ''].join('\r\n');
  assert.deepEqual(fromWindows(listed, 'C:\\Users\\Ada'), [{ at: 0, path: 'C:\\Users\\Ada\\source\\repos\\engine' }]);
  const self = installation();
  self.context.workers.execute = async (_worker: string, options: ExecuteOptions) => (options.command === 'sh'
    ? { ok: true, value: { stdout: 'MINGW64_NT-10.0\n', stderr: '', exitCode: 0 } }
    : { ok: true, value: { stdout: `C:\\Users\\Ada${listed}`, stderr: '', exitCode: 0 } });
  self.projects.push({ id: 'p1', name: 'Engine', workerId: 'w1', directory: 'c:\\users\\ada\\source\\repos\\engine\\', base: 'main', setupCommands: [], teardownCommands: [], runCommands: [], sparsePaths: [], problem: null, workspaces: [] });
  const found = (await findRepositories(self.context)) as { repositories: { name: string; project: string | null }[] };
  assert.deepEqual(found.repositories.map(({ name, project }) => [name, project]), [['engine', 'Engine']], 'the same directory in another case is that project');

  const ran: string[] = [];
  self.context.workers.execute = async (_worker: string, options: ExecuteOptions) => {
    ran.push(`${options.command} ${options.args.join(' ')}`);
    if (options.command === 'sh') return { ok: false, message: 'sh is not on the PATH.', retriable: false };
    return { ok: true, value: { stdout: 'C:\\Users\\Ada\r\nDocuments\r\nFRONTIER-DEMO\r\n', stderr: '', exitCode: 0 } };
  };
  let asked: unknown;
  self.context.projects.create = async (options) => { asked = options.source; return { ok: false, retriable: true, message: 'Git refused.' }; };
  await makeDemo(self.context, {});
  assert.deepEqual(asked, { kind: 'new', parent: 'C:\\Users\\Ada', name: 'frontier-demo-2' }, 'a name taken in another case is taken');
  assert.deepEqual(ran, ['sh -c uname -s && pwd && ls -A', 'cmd.exe /d /c chcp 65001>nul&cd&dir /b /a']);
});
