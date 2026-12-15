import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ExecuteOptions, MethodCallContext, TranscriptEvent, TurnEvent } from '../../application';
import { models, runtimeOptions } from '../src/agent.ts';
import type { Pace } from '../src/host/guide.ts';
import { openCodeId } from '../src/shared.ts';

const here = dirname(fileURLToPath(import.meta.url));
export const words = (JSON.parse(readFileSync(join(here, '..', 'translations.json'), 'utf8')) as { en: Record<string, string> }).en;

export const quick: Pace = { installMilliseconds: 300, againMilliseconds: 40, toldMilliseconds: 60, lookMilliseconds: 10, firstMilliseconds: 80, betweenMilliseconds: 80, toolMilliseconds: 200, writeMilliseconds: 5, idleMilliseconds: 60_000 };

// What the agent does with a prompt: tells `says` of each event and ends the turn.
export interface Turn { prompt: string; says(event: Partial<TranscriptEvent> & { type: TranscriptEvent['type'] }): void; ends(stopReason?: string | null, error?: string): void }
export type Agent = (turn: Turn) => void;

export interface Installation {
  context: MethodCallContext;
  store: Map<string, unknown>;
  created: Record<string, unknown>[];
  released: string[];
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
  workspaces: { name: string; directory: string }[];
}

export function installation(): Installation {
  const store = new Map<string, unknown>();
  const revisions = new Map<string, string>();
  let counted = 0;
  const put = (key: string, value: unknown): void => { counted += 1; store.set(key, JSON.parse(JSON.stringify(value))); revisions.set(key, String(counted)); };
  const sessions = new Map<string, unknown>();
  const self: Installation = {
    context: undefined as unknown as MethodCallContext, store, created: [], released: [], canceled: [], prompts: [], executed: [],
    home: mkdtempSync(join(tmpdir(), 'onboarding-test-')), agent: ({ says, ends }) => { says({ type: 'text', id: 't', delta: 'Hello.', text: null, partial: true }); ends(); },
    ready: true, reason: null, models: models.map((model) => model.id), options: Object.keys(runtimeOptions), workspaces: [],
  };
  const fine = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });
  const sessionOf = (id: string, agentSessionId: string): unknown => {
    const transcripts = new Set<(event: TranscriptEvent) => void>();
    const turns = new Set<(event: TurnEvent) => void>();
    let active = true;
    let count = 0;
    const subscribe = <T>(set: Set<T>, handler: T) => { set.add(handler); return { unsubscribe: () => set.delete(handler) }; };
    const session = {
      id, isActive: () => active, agentSessionId: () => agentSessionId, end: () => { active = false; },
      transcript: { follow: (handler: (event: TranscriptEvent) => void) => subscribe(transcripts, handler) },
      watchTurns: (handler: (event: TurnEvent) => void) => subscribe(turns, handler),
      cancel: async (turnId: string) => { self.canceled.push(turnId); return fine(undefined); },
      prompt: async ({ prompt }: { prompt: string }) => {
        count += 1;
        const turnId = `${id}-turn-${count}`;
        self.prompts.push(prompt);
        setTimeout(() => self.agent({
          prompt,
          says: (event) => { for (const handler of transcripts) handler({ at: 0, turnId, ...event } as unknown as TranscriptEvent); },
          ends: (stopReason = 'end_turn', error) => { for (const handler of turns) handler({ type: 'turn.finished', turnId, stopReason, error: error ?? null } as unknown as TurnEvent); },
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
    translate: (token: string) => words[token] ?? `MISSING ${token}`,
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
      execute: async (_worker: string, options: ExecuteOptions) => {
        self.executed.push(options);
        const ran = spawnSync(options.command, options.args, { cwd: options.cwd ?? self.home, env: { PATH: process.env.PATH, HOME: self.home }, input: options.stdin ?? '', encoding: 'utf8' });
        if (ran.error) return { ok: false, message: ran.error.message, retriable: false };
        return fine({ stdout: ran.stdout, stderr: ran.stderr, exitCode: ran.status ?? 1 });
      },
    },
    workspaces: { list: async () => fine(self.workspaces) },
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
      release: async (id: string) => { self.released.push(id); (sessions.get(id) as { end(): void } | undefined)?.end(); return fine(undefined); },
    },
  } as unknown as MethodCallContext;
  return self;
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
