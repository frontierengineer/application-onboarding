export const applicationId = 'github.com/frontierengineer/application-onboarding';
export const openCodeId = 'github.com/frontierengineer/application-opencode';
export const chatId = 'github.com/frontierengineer/application-chat';
export const gitProvisionerId = 'github.com/frontierengineer/application-git-provisioner';
export const liveWallId = 'github.com/frontierengineer/application-live-wall';

export type Offer = 'workspace' | 'repositories';

// One line of the conversation as every surface shows it, oldest first by key. `person` is what they said, `picked`
// the item or the button they pressed, `guide` a reply, its text growing while it is `writing`. A reply is spoken on
// the surface the person acted at alone.
export interface Entry {
  who: 'person' | 'picked' | 'guide';
  at: number;
  text: string;
  surfaceId: string;
  state: 'writing' | 'done' | 'failed';
  // What the reply is held up by before it begins, such as OpenCode being installed.
  waiting?: string;
  // What the guide did as it replied, such as opening a page, in order.
  steps?: string[];
  // Why the reply failed or came without the agent, worded for the person; '' when neither.
  problem?: string;
  // What to send again when the person asks.
  retry?: Ask;
  // Whether the person stopped the reply, whatever there was of it.
  stopped?: true;
  // What the person can press next, under the reply it came with: to have a demo made or find a repository of theirs,
  // or to find one alone.
  offer?: Offer;
}

// What a surface asks the guide to answer.
export interface Ask {
  surfaceId: string;
  surfaceTitle: string;
  language: string;
  // What the person said or wrote; '' when they pressed something instead.
  text: string;
  spoken?: boolean;
  item?: string;
  // The repository the person chose, or had made, for their workspace.
  repository?: { workerId: string; workerTitle: string; path: string; demo: boolean };
}

// What the store keeps of one item: `person` stays as they said; `seen` is what Frontier itself shows.
export interface ItemState { done: boolean; by: 'person' | 'agent' | 'seen'; at: number }
export interface Checklist { items: Record<string, ItemState>; current: string | null }

// The session the guide runs in, and what its agent was last told of itself.
export interface KeptSession { sessionId: string; agentSessionId: string | null; workerId: string; modelId: string; instructed: string | null }

export interface FoundRepository { workerId: string; workerTitle: string; path: string; name: string }

export const conversationPrefix = 'conversation/';
export const checklistKey = 'checklist';
export const sessionKey = 'session';
export const greetingKey = 'greeting';

export const emptyChecklist: Checklist = { items: {}, current: null };

let last = 0;
// Keys sort by when they were made, two in one millisecond too.
export function entryKey(now: number): string {
  last = Math.max(last + 1, now);
  return `${conversationPrefix}${String(last).padStart(15, '0')}`;
}

export function isEntry(value: unknown): value is Entry {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Entry;
  return ['person', 'picked', 'guide'].includes(entry.who) && typeof entry.text === 'string' && typeof entry.at === 'number';
}

export function readChecklist(value: unknown): Checklist {
  if (typeof value !== 'object' || value === null) return emptyChecklist;
  const kept = value as Partial<Checklist>;
  const items = Object.entries(kept.items ?? {}).filter((entry): entry is [string, ItemState] => typeof entry[1]?.done === 'boolean');
  return { items: Object.fromEntries(items), current: typeof kept.current === 'string' ? kept.current : null };
}

export function nameOf(path: string): string {
  const parts = path.split(/[\\/]+/).filter((part) => part !== '');
  return parts[parts.length - 1] ?? path;
}
