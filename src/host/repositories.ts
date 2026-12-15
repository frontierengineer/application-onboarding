import type { Failure, MethodCallContext, Result, Unavailable, Worker } from '../../../application';
import { type FoundRepository, nameOf } from '../shared.ts';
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

Nothing else uses this directory, so delete it whenever you like.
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

// The commit's author is given for it alone, so nothing of the person's git setup is read or changed for it.
const author = ['-c', 'user.name=Frontier demo', '-c', 'user.email=demo@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false'];

async function connected(context: MethodCallContext): Promise<Answer<Worker[]>> {
  const workers = await context.workers.list();
  if (!workers.ok) return workers;
  const here = workers.value.filter((worker) => worker.isConnected());
  return here.length === 0 ? failure(text(context, 'error.no_worker'), true) : here;
}

const lastLine = (said: string): string => said.trim().split('\n').pop() ?? '';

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
  // Windows is a worker with no sh, or with the one Git brings, which names paths as nothing else there does.
  const system = await context.workers.execute(worker.id, { command: 'sh', args: ['-c', 'uname -s'] });
  if (!system.ok || /^(MINGW|MSYS|CYGWIN)/i.test(system.value.stdout)) {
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

export async function findRepositories(context: MethodCallContext): Promise<Answer<Record<string, unknown>>> {
  const workers = await connected(context);
  if (!Array.isArray(workers)) return workers;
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
    for (const { at, path } of looked.value.found) found.push({ at, path, workerId: worker.id, workerTitle: worker.title(), name: nameOf(path) });
  }));
  found.sort((a, b) => b.at - a.at);
  return { repositories: found.slice(0, mostFound).map(({ at: _at, ...repository }) => repository), skipped, problems };
}

// On a Mac with no developer tools git is a stand-in that opens an installer when it is run, so that is found out
// without running it. Nothing but a Mac has xcode-select.
async function hasGit(context: MethodCallContext, worker: Worker): Promise<boolean> {
  const tools = await context.workers.execute(worker.id, { command: 'xcode-select', args: ['-p'] });
  if (tools.ok && tools.value.exitCode !== 0) return false;
  const git = await context.workers.execute(worker.id, { command: 'git', args: ['--version'] });
  return git.ok && git.value.exitCode === 0;
}

// A new repository in a directory of its own under the home directory, never one that is there, with one commit in
// it. git alone makes it, files and all, so it is made the same way on every system.
async function demoOn(context: MethodCallContext, worker: Worker): Promise<Result<string>> {
  const git = async (args: string[], stdin?: string): Promise<Result<string>> => {
    const ran = await context.workers.execute(worker.id, { command: 'git', args, timeoutMilliseconds: 30_000, ...(stdin === undefined ? {} : { stdin }) });
    if (!ran.ok) return ran;
    return ran.value.exitCode === 0 ? { ok: true, value: ran.value.stdout.trim() } : failure(lastLine(ran.value.stderr) || `git ended with ${ran.value.exitCode}`, true);
  };
  // git goes into a directory before it does anything, so it tells whether there is one by that name.
  let name = 'frontier-demo';
  for (let number = 2; (await git(['-C', name, '--version'])).ok; number += 1) {
    if (number > 50) return failure(name, false);
    name = `frontier-demo-${number}`;
  }
  const begun = await git(['init', '-q', name]);
  if (!begun.ok) return begun;
  const inside = (args: string[], stdin?: string): Promise<Result<string>> => git(['-C', name, ...author, ...args], stdin);
  const branch = await inside(['symbolic-ref', 'HEAD', 'refs/heads/main']);
  if (!branch.ok) return branch;
  for (const [file, content] of Object.entries(demoFiles)) {
    const kept = await inside(['hash-object', '-w', '--stdin'], content);
    if (!kept.ok) return kept;
    const added = await inside(['update-index', '--add', '--cacheinfo', `100644,${kept.value},${file}`]);
    if (!added.ok) return added;
  }
  const committed = await inside(['commit', '-q', '-m', 'A small page to try an agent on']);
  if (!committed.ok) return committed;
  const written = await inside(['checkout', '-q', '-f', 'HEAD', '--', '.']);
  return written.ok ? inside(['rev-parse', '--show-toplevel']) : written;
}

export async function makeDemo(context: MethodCallContext, input: Record<string, unknown>): Promise<Answer<{ workerId: string; workerTitle: string; path: string; demo: true }>> {
  const workers = await connected(context);
  if (!Array.isArray(workers)) return workers;
  const worker = workers.find((each) => each.id === input.workerId) ?? workers[0];
  if (worker === undefined) return failure(text(context, 'error.no_worker'), true);
  if (!await hasGit(context, worker)) return failure(text(context, 'demo.no_git', { worker: worker.title() }), false);
  const made = await demoOn(context, worker);
  if (!made.ok) return failure(text(context, 'demo.failed', { worker: worker.title(), reason: made.message }), true);
  const path = made.value;
  return { workerId: worker.id, workerTitle: worker.title(), path, demo: true };
}
