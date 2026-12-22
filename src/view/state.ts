import type { Runtime, Subscription, SurfaceContext } from '../../../application';
import { type Agent, judgeAgent } from '../agent.ts';
import { itemIds } from '../items.ts';
import { type Checklist, type Entry, applicationId, chatId, checklistKey, conversationPrefix, isEntry, liveWallId, openCodeId, readChecklist } from '../shared.ts';
import { watchStore } from '../watching.ts';

const askAgainMilliseconds = 15_000;

export interface Watch { stop(): void; again(): void }

// Reads `read` at first, whenever anything `on` tells of changes, and now and then: not everything read tells of
// its changes.
function watched(read: () => Promise<void>, on: ((changed: () => void) => Subscription)[]): Watch {
  let stopped = false;
  let reading = false;
  let again = false;
  const run = async (): Promise<void> => {
    if (stopped) return;
    if (reading) { again = true; return; }
    reading = true;
    await read();
    reading = false;
    if (again) { again = false; void run(); }
  };
  const changed = (): void => void run();
  const subscriptions = on.map((subscribe) => subscribe(changed));
  const timer = setInterval(changed, askAgainMilliseconds);
  changed();
  return { again: changed, stop: () => { stopped = true; clearInterval(timer); for (const subscription of subscriptions) subscription.unsubscribe(); } };
}

// The conversation, oldest first, at first and after every change. Each change names its line, so only that one is
// read again as a reply grows.
export function watchConversation(context: SurfaceContext, shown: (entries: ReadonlyMap<string, Entry>) => void): Watch {
  const lines = new Map<string, Entry>();
  const dirty = new Set<string>();
  const show = (): void => shown(new Map([...lines].sort(([a], [b]) => (a < b ? -1 : 1))));
  let first = true;
  const readOne = async (key: string): Promise<void> => {
    const read = await context.store.getJson<unknown>(key);
    if (!read.ok) return;
    if (isEntry(read.value)) lines.set(key, read.value);
    else lines.delete(key);
  };
  const all = watched(async () => {
    const keys = await context.store.list(conversationPrefix);
    if (!keys.ok) return;
    for (const key of lines.keys()) if (!keys.value.includes(key)) lines.delete(key);
    await Promise.all(keys.value.filter((key) => lines.get(key) === undefined || lines.get(key)?.state === 'writing').map(readOne));
    first = false;
    show();
  }, []);
  let reading = false;
  const readDirty = async (): Promise<void> => {
    if (reading) return;
    reading = true;
    while (dirty.size > 0) {
      const keys = [...dirty];
      dirty.clear();
      await Promise.all(keys.map(readOne));
      if (!first) show();
    }
    reading = false;
  };
  const subscription = watchStore(context.store, conversationPrefix, ({ key }) => {
    dirty.add(key);
    void readDirty();
  }, () => all.again());
  return { again: all.again, stop: () => { all.stop(); subscription.unsubscribe(); } };
}

export function watchChecklist(context: SurfaceContext, shown: (checklist: Checklist) => void): Watch {
  return watched(async () => {
    const read = await context.store.getJson<unknown>(checklistKey);
    if (read.ok) shown(readChecklist(read.value));
  }, [(changed) => watchStore(context.store, checklistKey, changed, changed)]);
}

// How long an installation that has just started is given to tell of OpenCode before it is said not to be installed.
const toldMilliseconds = 30_000;

export function watchAgent(context: SurfaceContext, shown: (agent: Agent) => void): Watch {
  const began = Date.now();
  return watched(async () => {
    const [workers, runtime] = await Promise.all([context.workers.list(), context.runtimes.get(openCodeId)]);
    if (!workers.ok) return;
    const found: Runtime | null = runtime.ok ? runtime.value : null;
    const agent = judgeAgent(workers.value, found);
    const untold = agent.kind === 'missing' && agent.what === 'opencode' && Date.now() - began < toldMilliseconds;
    shown(untold ? { kind: 'waiting', reason: '' } : agent);
  }, [(changed) => context.workers.onChanged(changed), (changed) => context.runtimes.onChanged(changed)]);
}

// What Frontier itself shows the person has done, item by item. A chat is any public session, which every chat is and
// this Application's own is not.
export async function seenItems(context: SurfaceContext, checklist: Checklist): Promise<string[]> {
  const open = (item: string): boolean => checklist.items[item] === undefined;
  const seen: string[] = [];
  if (open('project') || open('own-work')) {
    const projects = await context.projects.list();
    if (projects.ok) {
      if (projects.value.length > 0) seen.push('project');
      if (projects.value.some((project) => !/[\\/]frontier-demo(-\d+)?$/.test(project.directory))) seen.push('own-work');
    }
  }
  if (open('chat')) {
    const chats = await context.methods.call<{ chats?: unknown[] }>(chatId, 'list-chats', {});
    if (chats.ok && (chats.value.chats?.length ?? 0) > 0) seen.push('chat');
  }
  if (open('install')) {
    const wall = await context.methods.call(liveWallId, 'describe', {});
    if (wall.ok) seen.push('install');
  }
  return seen.filter((item) => open(item) && itemIds.includes(item));
}

export function watchSeen(context: SurfaceContext, checklist: () => Checklist | null): Watch {
  return watched(async () => {
    const kept = checklist();
    if (kept === null) return;
    for (const item of await seenItems(context, kept)) await context.methods.call(applicationId, 'set-item', { item, done: true, seen: true });
  }, [(changed) => context.projects.onChanged(changed), (changed) => context.sessions.onChanged(changed)]);
}

export async function ask(context: SurfaceContext, what: Record<string, unknown>): Promise<string | null> {
  const sent = await context.methods.call(applicationId, 'send', {
    surfaceId: context.currentSurface.id, surfaceTitle: context.currentSurface.title(), language: context.currentSurface.language(), ...what,
  });
  return sent.ok ? null : sent.message;
}
