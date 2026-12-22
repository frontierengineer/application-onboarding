import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ExecuteOptions, Failure, MethodCallContext, Project, ProjectCreateOptions, RepositoryInfo, Result, TranscriptEvent, TurnEvent } from '../../application';
import { models, runtimeOptions } from '../src/agent.ts';
import type { Pace } from '../src/host/guide.ts';
import { openCodeId } from '../src/shared.ts';

const here = dirname(fileURLToPath(import.meta.url));
export const words = (JSON.parse(readFileSync(join(here, '..', 'translations.json'), 'utf8')) as { en: Record<string, string> }).en;

export const quick: Pace = { followMilliseconds: 20, installMilliseconds: 300, againMilliseconds: 40, toldMilliseconds: 60, lookMilliseconds: 10, firstMilliseconds: 80, betweenMilliseconds: 80, toolMilliseconds: 200, writeMilliseconds: 5, idleMilliseconds: 60_000 };

// What the agent does with a prompt: tells `says` of each event and ends the turn. `drops` loses the connection to
// its Worker: whoever follows the transcript and asked to be told is told so, retriably unless said otherwise, and
// hears no more, and nobody hears a turn end until the transcript is followed again.
export interface Turn { prompt: string; says(event: Partial<TranscriptEvent> & { type: TranscriptEvent['type'] }): void; ends(stopReason?: string | null, error?: string): void; drops(retriable?: boolean): void }
export type Agent = (turn: Turn) => void;

export interface Installation {
  context: MethodCallContext;
  store: Map<string, unknown>;
  created: Record<string, unknown>[];
  ended: string[];
  canceled: string[];
  prompts: string[];
  executed: ExecuteOptions[];
  home: string;
  agent: Agent;
  ready: boolean;
  reason: string | null;
  // What OpenCode offers, or null where no Worker has told of it.
  models: string[] | null;
  options: string[];
  // The projects Frontier knows, and what each call of context.projects was asked, in order.
  projects: Project[];
  asked: string[];
  // What Frontier answers in place of reading a directory, or of committing, where a test says; undefined does it.
  reading?: (directory: string) => Result<RepositoryInfo> | undefined;
  committing?: Result<{ hash: string; paths: string[] }>;
}

// Frontier's own git, as Core runs it for a project: the application under test never runs git.
export const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: '/nowhere', GIT_CONFIG_NOSYSTEM: '1' } }).trim();

export function installation(): Installation {
  const store = new Map<string, unknown>();
  const revisions = new Map<string, string>();
  let counted = 0;
  const put = (key: string, value: unknown): void => { counted += 1; store.set(key, JSON.parse(JSON.stringify(value))); revisions.set(key, String(counted)); };
  const sessions = new Map<string, unknown>();
  const self: Installation = {
    context: undefined as unknown as MethodCallContext, store, created: [], ended: [], canceled: [], prompts: [], executed: [],
    home: mkdtempSync(join(tmpdir(), 'onboarding-test-')), agent: ({ says, ends }) => { says({ type: 'text', id: 't', delta: 'Hello.', text: null, partial: true }); ends(); },
    ready: true, reason: null, models: models.map((model) => model.id), options: Object.keys(runtimeOptions), projects: [], asked: [],
  };
  const fine = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });
  const sessionOf = (id: string, agentSessionId: string): unknown => {
    const transcripts = new Set<(event: TranscriptEvent) => void>();
    const turns = new Set<(event: TurnEvent) => void>();
    let active = true;
    let count = 0;
    const subscribe = <T>(set: Set<T>, handler: T) => { set.add(handler); return { unsubscribe: () => set.delete(handler) }; };
    const history: TranscriptEvent[] = [];
    const lost = new Map<(event: TranscriptEvent) => void, (failure: Failure) => void>();
    let dropped = false;
    const session = {
      id, isActive: () => active, agentSessionId: () => agentSessionId, end: () => { active = false; },
      transcript: {
        history: async () => fine([...history]),
        follow: (handler: (event: TranscriptEvent) => void) => {
          dropped = false;
          const following = subscribe(transcripts, handler);
          return { unsubscribe: () => { lost.delete(handler); following.unsubscribe(); }, onLost: (told: (failure: Failure) => void) => { lost.set(handler, told); } };
        },
      },
      watchTurns: (handler: (event: TurnEvent) => void) => subscribe(turns, handler),
      cancel: async (turnId: string) => { self.canceled.push(turnId); return fine(undefined); },
      prompt: async ({ prompt }: { prompt: string }) => {
        count += 1;
        const turnId = `${id}-turn-${count}`;
        self.prompts.push(prompt);
        history.push({ type: 'turn_start', userPrompt: prompt, turnId, timestamp: 0 });
        setTimeout(() => self.agent({
          prompt,
          says: (event) => {
            history.push({ timestamp: 0, ...event } as unknown as TranscriptEvent);
            for (const handler of transcripts) handler({ at: 0, turnId, ...event } as unknown as TranscriptEvent);
          },
          ends: (stopReason = 'end_turn', error) => {
            if (error !== undefined) history.push({ type: 'error', code: 'failed', message: error, recoverable: false, timestamp: 0 });
            history.push({ type: 'done', stopReason, timestamp: 0 } as unknown as TranscriptEvent);
            if (!dropped) for (const handler of turns) handler({ type: 'turn.finished', turnId, stopReason, error: error ?? null } as unknown as TurnEvent);
          },
          drops: (retriable = true) => {
            dropped = true;
            for (const [handler, told] of [...lost]) {
              transcripts.delete(handler);
              lost.delete(handler);
              told({ ok: false, message: 'The Worker dropped.', retriable });
            }
          },
        }), 5);
        return fine({ turnId });
      },
    };
    sessions.set(id, session);
    return session;
  };
  const worker = { id: 'w1', title: () => 'Study computer', isConnected: () => true };
  self.context = {
    applicationId: 'github.com/frontierengineer/application-onboarding',
    sessionId: null,
    translate: (token: string, values: Record<string, string | number> = {}) => (words[token] ?? `MISSING ${token}`).replace(/\{([a-z]\w*)\}/g, (whole: string, name: string) => (name in values ? String(values[name]) : whole)),
    logger: { debug: async () => undefined, info: async () => undefined, warn: async () => undefined, error: async () => undefined },
    store: {
      getJson: async (key: string) => fine(store.get(key) ?? null),
      putJson: async ({ key, value }: { key: string; value: unknown }) => { put(key, value); return fine(undefined); },
      getJsonEntry: async (key: string) => fine(store.has(key) ? { value: store.get(key), revision: revisions.get(key) } : null),
      putJsonEntry: async ({ key, value, revision }: { key: string; value: unknown; revision: string | null }) => {
        if ((revisions.get(key) ?? null) !== revision) return { ok: false, message: 'changed meanwhile', retriable: true };
        put(key, value);
        return fine({ revision: revisions.get(key) });
      },
      list: async (prefix: string) => fine([...store.keys()].filter((key) => key.startsWith(prefix)).sort()),
      delete: async (key: string) => { store.delete(key); revisions.delete(key); return fine(undefined); },
    },
    workers: {
      list: async () => fine([worker]),
      get: async (id: string) => (id === worker.id ? fine(worker) : { ok: false, message: 'No worker has that id.', retriable: false, field: 'workerId' }),
      execute: async (_worker: string, options: ExecuteOptions) => {
        self.executed.push(options);
        const ran = spawnSync(options.command, options.args, { cwd: options.cwd ?? self.home, env: { PATH: process.env.PATH, HOME: self.home }, input: options.stdin ?? '', encoding: 'utf8' });
        if (ran.error) return { ok: false, message: ran.error.message, retriable: false };
        return fine({ stdout: ran.stdout, stderr: ran.stderr, exitCode: ran.status ?? 1 });
      },
    },
    projects: projectsOf(self),
    runtimes: {
      get: async () => (self.models === null ? { ok: false, message: 'no such Runtime', retriable: false } : fine({
        id: openCodeId, title: 'OpenCode', options: self.options.map((key) => ({ type: 'text', key, label: key })),
        on: () => ({ workerId: 'w1', ready: self.ready, reason: self.reason, models: self.ready ? (self.models ?? []).map((id) => ({ label: id, versions: [{ id, label: id, contextWindow: null, settings: [] }] })) : [] }),
      })),
    },
    sessions: {
      create: async (options: Record<string, unknown>) => {
        self.created.push(options);
        return fine(sessionOf(`s${self.created.length}`, typeof options.agentSessionId === 'string' ? options.agentSessionId : `agent-${self.created.length}`));
      },
      get: async (id: string) => (sessions.has(id) ? fine(sessions.get(id)) : { ok: false, message: 'no such session', retriable: false }),
      end: async (id: string) => { self.ended.push(id); (sessions.get(id) as { end(): void } | undefined)?.end(); return fine(undefined); },
    },
  } as unknown as MethodCallContext;
  return self;
}

// What Frontier's Projects do on this machine, the worker's home being the test's own directory: a directory read as
// git sees it, a project added from a repository, a directory made one or a new one, and a commit to its checkout.
function projectsOf(self: Installation): unknown {
  const fine = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });
  const refused = (message: string, field: string): { ok: false; message: string; retriable: false; field: string } => ({ ok: false, message, retriable: false, field });
  const absolute = (directory: string): string => (directory === '~' ? self.home : directory.startsWith('~/') ? join(self.home, directory.slice(2)) : directory);
  const top = (directory: string): string | null => { try { return git(directory, 'rev-parse', '--show-toplevel'); } catch { return null; } };
  const add = (directory: string, name?: string): Project => {
    const id = `p${self.projects.length + 1}`;
    const project: Project = {
      id, name: name ?? directory.slice(directory.lastIndexOf('/') + 1), workerId: 'w1', directory, base: 'main', setupCommands: [], teardownCommands: [], runCommands: [], sparsePaths: [], problem: null,
      workspaces: [{ id: `${id}-checkout`, kind: 'checkout', directory, branch: null, sessionIds: [], state: 'ready', problem: null, setupTerminalId: null, runTerminalId: null }],
    };
    self.projects.push(project);
    return project;
  };
  return {
    list: async () => fine(self.projects),
    get: async (id: string) => { self.asked.push(`get ${id}`); const found = self.projects.find((project) => project.id === id); return found ? fine(found) : refused('No project has that id.', 'projectId'); },
    readRepository: async (workerId: string, given: string) => {
      self.asked.push(`readRepository ${workerId} ${given}`);
      const directory = absolute(given);
      const instead = self.reading?.(directory);
      if (instead !== undefined) return instead;
      if (!directory.startsWith('/') || !existsSync(directory)) return refused(`${given} is not there.`, 'directory');
      const found = top(directory);
      if (found !== null && resolve(found) !== resolve(directory)) return { ...refused(`${given} is inside the repository at ${found}.`, 'directory'), detail: { kind: 'inside', top: found } };
      const projectId = self.projects.find((project) => project.directory === directory)?.id ?? null;
      return fine({ directory, isRepository: found !== null, defaultBranch: found === null ? '' : git(directory, 'symbolic-ref', '--short', 'HEAD'), branches: [], projectId });
    },
    create: async (options: ProjectCreateOptions) => {
      const { source } = options;
      self.asked.push(`create ${JSON.stringify(source)}`);
      if (source.kind === 'new') {
        const directory = join(source.parent, source.name);
        if (!source.parent.startsWith('/') || !existsSync(source.parent)) return refused(`${source.parent} is not there.`, 'source');
        if (existsSync(directory)) return refused(`${directory} is there already.`, 'source');
        mkdirSync(directory);
        git(directory, 'init', '-q', '-b', 'main');
        return fine(add(directory, options.name));
      }
      if (source.kind === 'initialize') {
        if (top(source.directory) !== null) return refused(`${source.directory} is in a repository.`, 'source');
        git(source.directory, 'init', '-q', '-b', 'main');
        return fine(add(source.directory, options.name));
      }
      if (top(source.directory) === null) return refused(`${source.directory} is not a repository.`, 'source');
      return fine(add(source.directory, options.name));
    },
    commit: async (workspaceId: string, input: { message: string }) => {
      self.asked.push(`commit ${workspaceId} ${input.message}`);
      if (self.committing !== undefined) return self.committing;
      const directory = self.projects.flatMap((project) => project.workspaces).find((workspace) => workspace.id === workspaceId)?.directory;
      if (directory === undefined) return refused('No workspace has that id.', 'workspaceId');
      git(directory, 'add', '-A');
      git(directory, '-c', 'user.name=The person', '-c', 'user.email=person@example.com', 'commit', '-q', '-m', input.message);
      return fine({ hash: git(directory, 'rev-parse', 'HEAD'), paths: git(directory, 'show', '--name-only', '--format=', 'HEAD').split('\n') });
    },
    onChanged: () => ({ unsubscribe: () => undefined }),
  };
}

// The conversation as a surface reads it, oldest first.
export const conversation = (self: Installation): Record<string, unknown>[] =>
  [...self.store.entries()].filter(([key]) => key.startsWith('conversation/')).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, value]) => value as Record<string, unknown>);

export async function finished(self: Installation, replies = 1): Promise<Record<string, unknown>> {
  for (let tries = 0; tries < 300; tries += 1) {
    const guide = conversation(self).filter((entry) => entry.who === 'guide');
    const last = guide.at(-1);
    if (guide.length >= replies && last !== undefined && last.state !== 'writing') return last;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`no reply was finished: ${JSON.stringify(conversation(self))}`);
}
