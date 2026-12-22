import type { Failure, MethodCallContext, Project, Result, Unavailable, Worker } from '../../../application';
import { type AddedProject, type Adding, type FoundRepository, nameOf } from '../shared.ts';
import { failure, text } from '../text.ts';

type Answer<T> = T | Failure | Unavailable;

export const mostFound = 60;

// The git repositories under the home directory, four directories deep, the one worked in last first. A Mac asks the
// person before anything reads their Documents, Desktop or Downloads, so there those are left out and the first line
// says so; hidden directories and installed packages are never looked in.
export const findScript = `
cd "$HOME" || exit 1
if [ "$(uname -s)" = Darwin ]; then
  echo skipped
  set -- -path ./Library -o -path ./Documents -o -path ./Desktop -o -path ./Downloads -o -path ./Movies -o -path ./Music -o -path ./Pictures -o -path ./Public -o -path ./Applications
else
  echo whole
  set -- -path ./snap
fi
find . -maxdepth 5 \\( "$@" -o -name node_modules -o -name vendor -o \\( -name '.?*' ! -name .git \\) \\) -prune -o -name .git -prune -print 2>/dev/null | while IFS= read -r git; do
  dir=\${git%/.git}; dir=\${dir#.}
  [ -n "$dir" ] || continue
  at=$(stat -c %Y "$git/index" 2>/dev/null || stat -f %m "$git/index" 2>/dev/null || echo 0)
  printf '%s\\t%s%s\\n' "$at" "$HOME" "$dir"
done | sort -rn | head -n ${mostFound}
`;

const readme = `# Frontier demo

A very small web page to try an agent on. Open index.html in a browser to see it.

Things to ask an agent for:

- Change the colours to something calmer.
- Make the clock show seconds.
- Add a button that says hello in another language each time.

Frontier knows it as a project. Whenever you like, remove that project on the Projects page and delete this directory.
`;

const page = `<!doctype html>
<html lang="en">
  <meta charset="utf-8">
  <title>Frontier demo</title>
  <style>
    body { font-family: system-ui, sans-serif; display: grid; place-content: center; min-height: 100vh; margin: 0; text-align: center; background: #f4f1ea; color: #23312b; }
    time { font-size: 3rem; }
  </style>
  <h1>Hello from your demo</h1>
  <time></time>
  <script>
    const show = () => { document.querySelector('time').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
    show();
    setInterval(show, 1000);
  </script>
</html>
`;

export const demoFiles: Readonly<Record<string, string>> = { 'README.md': readme, 'index.html': page };
export const demoMessage = 'A small page to try an agent on';

async function connected(context: MethodCallContext): Promise<Answer<Worker[]>> {
  const workers = await context.workers.list();
  if (!workers.ok) return workers;
  const here = workers.value.filter((worker) => worker.isConnected());
  return here.length === 0 ? failure(text(context, 'error.no_worker'), true) : here;
}

// The reason a call gave, said as what it means here, as the same kind of answer.
const worded = (why: Failure | Unavailable, message: string): Failure | Unavailable => (why.unavailable ? { ok: false, unavailable: true, message } : { ...why, message });

const lastLine = (said: string): string => said.trim().split('\n').pop() ?? '';

// A Windows worker has no sh, or the one Git brings, which names paths as nothing else there does.
const fromWindowsSh = (system: Result<{ stdout: string }>): boolean => !system.ok || /^(MINGW|MSYS|CYGWIN)/i.test(system.value.stdout);

interface Looked { skipped: boolean; found: { at: number; path: string }[] }

// What `dir` lists on a Windows worker: every `.git` under the home directory, of which the ones in hidden,
// installed or deep places are left out here, as the script above leaves them out elsewhere.
export function fromWindows(listed: string, home: string): { at: number; path: string }[] {
  const found: { at: number; path: string }[] = [];
  for (const line of listed.split(/\r?\n/)) {
    if (!/[\\/]\.git$/.test(line)) continue;
    const path = line.slice(0, -5);
    if (!path.toLowerCase().startsWith(home.toLowerCase())) continue;
    const parts = path.slice(home.length).split(/[\\/]/).filter((part) => part !== '');
    if (parts.length === 0 || parts.length > 4 || parts.some((part) => part.startsWith('.') || ['node_modules', 'vendor', 'appdata'].includes(part.toLowerCase()))) continue;
    found.push({ at: 0, path });
  }
  return found.slice(0, mostFound);
}

async function lookOn(context: MethodCallContext, worker: Worker): Promise<Result<Looked>> {
  const system = await context.workers.execute(worker.id, { command: 'sh', args: ['-c', 'uname -s'] });
  if (fromWindowsSh(system)) {
    const listed = await context.workers.execute(worker.id, { command: 'cmd.exe', args: ['/d', '/c', 'chcp 65001>nul&cd&dir /s /b /a:d .git'], timeoutMilliseconds: 60_000 });
    if (!listed.ok) return system.ok ? listed : system;
    const end = listed.value.stdout.search(/\r?\n/);
    return { ok: true, value: { skipped: false, found: end < 0 ? [] : fromWindows(listed.value.stdout.slice(end), listed.value.stdout.slice(0, end).trim()) } };
  }
  const ran = await context.workers.execute(worker.id, { command: 'sh', args: ['-c', findScript], timeoutMilliseconds: 30_000 });
  if (!ran.ok) return ran;
  if (ran.value.exitCode !== 0) return failure(lastLine(ran.value.stderr), true);
  const [first, ...lines] = ran.value.stdout.split('\n');
  const found = lines.flatMap((line) => {
    const tab = line.indexOf('\t');
    return tab > 0 && tab < line.length - 1 ? [{ at: Number(line.slice(0, tab)) || 0, path: line.slice(tab + 1) }] : [];
  });
  return { ok: true, value: { skipped: first === 'skipped', found } };
}

// One directory written two ways: Windows' paths are the same in any case.
const samePath = (one: string, other: string): boolean => {
  const plain = (path: string): string => path.replace(/[\\/]+$/, '');
  return /^[A-Za-z]:/.test(one) ? plain(one).toLowerCase() === plain(other).toLowerCase() : plain(one) === plain(other);
};

// The name of the Project the top of a repository is already, as Frontier reads that directory; where Frontier cannot
// read it or its Project, it is named none.
async function projectAtTop(context: MethodCallContext, workerId: string, top: string): Promise<string | null> {
  const read = await context.projects.readRepository(workerId, top);
  if (!read.ok || read.value.projectId === null) return null;
  const project = await context.projects.get(read.value.projectId);
  return project.ok ? project.value.name : null;
}

// The name of the Project each directory on a worker is already; where Frontier cannot list its Projects, none is
// named one.
async function projectsAt(context: MethodCallContext): Promise<(workerId: string, path: string) => string | null> {
  const listed = await context.projects.list();
  const projects = listed.ok ? listed.value : [];
  return (workerId, path) => projects.find((project) => project.workerId === workerId && samePath(project.directory, path))?.name ?? null;
}

export async function findRepositories(context: MethodCallContext): Promise<Answer<Record<string, unknown>>> {
  const workers = await connected(context);
  if (!Array.isArray(workers)) return workers;
  const projectAt = await projectsAt(context);
  const found: (FoundRepository & { at: number })[] = [];
  const problems: string[] = [];
  let skipped = false;
  await Promise.all(workers.map(async (worker) => {
    const looked = await lookOn(context, worker);
    if (!looked.ok) {
      problems.push(text(context, 'repositories.not_looked', { worker: worker.title(), reason: looked.message }));
      return;
    }
    if (looked.value.skipped) skipped = true;
    for (const { at, path } of looked.value.found) found.push({ at, path, workerId: worker.id, workerTitle: worker.title(), name: nameOf(path), project: projectAt(worker.id, path) });
  }));
  found.sort((a, b) => Number(a.project !== null) - Number(b.project !== null) || b.at - a.at);
  return { repositories: found.slice(0, mostFound).map(({ at: _at, ...repository }) => repository), skipped, problems };
}

// The project as the guide is told of it.
const added = (project: Project, worker: Worker, how: Partial<Pick<AddedProject, 'demo' | 'initialized' | 'already'>>): AddedProject =>
  ({ id: project.id, workerId: worker.id, workerTitle: worker.title(), directory: project.directory, name: project.name, demo: false, initialized: false, already: false, ...how });

// Frontier itself tells what the directory is to git and adds it; nothing here runs git.
export async function addProject(context: MethodCallContext, input: Record<string, unknown>): Promise<Answer<Adding>> {
  const { workerId, directory } = input;
  if (typeof workerId !== 'string' || workerId === '') return failure(text(context, 'error.no_worker'), false, 'workerId');
  if (typeof directory !== 'string' || directory === '') return failure(text(context, 'add.no_directory'), false, 'directory');
  const worker = await context.workers.get(workerId);
  if (!worker.ok) return worker;
  const refused = (why: Failure | Unavailable, path: string): Failure | Unavailable => worded(why, text(context, 'add.failed', { path, worker: worker.value.title(), reason: why.message }));
  const read = await context.projects.readRepository(workerId, directory);
  if (!read.ok) {
    const top = read.unavailable ? undefined : read.detail?.kind === 'inside' ? read.detail.top : undefined;
    return typeof top === 'string' && top !== '' ? { outcome: 'inside', workerId, directory, top, project: await projectAtTop(context, workerId, top) } : refused(read, directory);
  }
  const repository = read.value;
  if (repository.projectId !== null) {
    const known = await context.projects.get(repository.projectId);
    return known.ok ? { outcome: 'added', project: added(known.value, worker.value, { already: true }) } : refused(known, repository.directory);
  }
  if (!repository.isRepository && input.initialize !== true) return { outcome: 'notRepository', workerId, directory: repository.directory };
  const created = await context.projects.create({ workerId, source: { kind: repository.isRepository ? 'repository' : 'initialize', directory: repository.directory } });
  if (!created.ok) return refused(created, repository.directory);
  return { outcome: 'added', project: added(created.value, worker.value, { initialized: !repository.isRepository }) };
}

// A tar archive of the files, as every tar reads it: a ustar header of 512 bytes before each file, its bytes padded
// to 512, and two empty blocks to end it.
export function tarOf(files: Readonly<Record<string, string>>, at: number): Uint8Array {
  const encoder = new TextEncoder();
  const blocks: Uint8Array[] = [];
  for (const [name, content] of Object.entries(files)) {
    const body = encoder.encode(content);
    const header = new Uint8Array(512);
    const put = (value: string, offset: number): void => header.set(encoder.encode(value), offset);
    const octal = (value: number, width: number): string => value.toString(8).padStart(width - 1, '0');
    put(name, 0);
    put(octal(0o644, 8), 100);
    put(octal(0, 8), 108);
    put(octal(0, 8), 116);
    put(octal(body.length, 12), 124);
    put(octal(Math.floor(at / 1000), 12), 136);
    put(' '.repeat(8), 148);
    put('0', 156);
    put('ustar\u000000', 257);
    put(`${octal(header.reduce((sum, byte) => sum + byte, 0), 7)}\u0000 `, 148);
    blocks.push(header, body, new Uint8Array((512 - (body.length % 512)) % 512));
  }
  blocks.push(new Uint8Array(1024));
  const archive = new Uint8Array(blocks.reduce((size, block) => size + block.length, 0));
  blocks.reduce((offset, block) => { archive.set(block, offset); return offset + block.length; }, 0);
  return archive;
}

// The worker's home directory, absolute as the worker spells it, and what is in it.
async function homeOf(context: MethodCallContext, worker: Worker): Promise<Result<{ home: string; names: Set<string> }>> {
  const unix = await context.workers.execute(worker.id, { command: 'sh', args: ['-c', 'uname -s && pwd && ls -A'] });
  const windows = fromWindowsSh(unix);
  const ran = windows ? await context.workers.execute(worker.id, { command: 'cmd.exe', args: ['/d', '/c', 'chcp 65001>nul&cd&dir /b /a'] }) : unix;
  if (!ran.ok) return ran;
  if (ran.value.exitCode !== 0) return failure(lastLine(ran.value.stderr) || `${windows ? 'cmd.exe' : 'sh'} ended with ${ran.value.exitCode}`, true);
  const lines = ran.value.stdout.split(/\r?\n/).slice(windows ? 0 : 1);
  const home = lines[0]?.trim() ?? '';
  return home === '' ? failure(text(context, 'demo.no_home'), true) : { ok: true, value: { home, names: new Set(lines.slice(1).map((name) => name.toLowerCase())) } };
}

// A new repository in a directory of its own in the home directory, never one that is there, added as a project,
// with a small page in it and one commit. Frontier makes the repository and commits; the files are put in it by tar,
// which every system the worker runs on has.
export async function makeDemo(context: MethodCallContext, input: Record<string, unknown>): Promise<Answer<AddedProject>> {
  const workers = await connected(context);
  if (!Array.isArray(workers)) return workers;
  const worker = workers.find((each) => each.id === input.workerId) ?? workers[0];
  if (worker === undefined) return failure(text(context, 'error.no_worker'), true);
  const notMade = (why: Failure | Unavailable): Failure | Unavailable => worded(why, text(context, 'demo.failed', { worker: worker.title(), reason: why.message }));
  const home = await homeOf(context, worker);
  if (!home.ok) return notMade(home);
  let name = 'frontier-demo';
  for (let number = 2; home.value.names.has(name); number += 1) name = `frontier-demo-${number}`;
  const made = await context.projects.create({ workerId: worker.id, source: { kind: 'new', parent: home.value.home, name } });
  if (!made.ok) return notMade(made);
  const project = made.value;
  // Pressed again, it makes another, so the person is told of the one that is there and not to press again.
  const unfinished = (why: Failure | Unavailable): Failure => failure(text(context, 'demo.unfinished', { worker: worker.title(), path: project.directory, reason: why.message }), false);
  const written = await context.workers.execute(worker.id, { command: 'tar', args: ['-x', '-f', '-'], cwd: project.directory, stdin: tarOf(demoFiles, Date.now()), timeoutMilliseconds: 30_000 });
  if (!written.ok) return unfinished(written);
  if (written.value.exitCode !== 0) return unfinished(failure(lastLine(written.value.stderr) || `tar ended with ${written.value.exitCode}`, true));
  const checkout = project.workspaces.find((workspace) => workspace.kind === 'checkout');
  if (checkout === undefined) return unfinished(failure(text(context, 'demo.no_checkout'), false));
  const committed = await context.projects.commit(checkout.id, { message: demoMessage });
  if (!committed.ok) return failure(text(context, 'demo.uncommitted', { worker: worker.title(), path: project.directory, reason: committed.message }), false);
  return added(project, worker, { demo: true });
}
