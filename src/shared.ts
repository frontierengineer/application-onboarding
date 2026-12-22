export const applicationId = 'github.com/frontierengineer/application-onboarding';
export const openCodeId = 'github.com/frontierengineer/application-opencode';
export const chatId = 'github.com/frontierengineer/application-chat';
export const liveWallId = 'github.com/frontierengineer/application-live-wall';

export type Offer = 'project' | 'repositories';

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
  // The Project added as the person pressed: their repository or the demo made for it.
  project?: AddedProject;
}

// A Project added for the person, as the guide is told of it. `demo` is the demo repository made for it; `initialized`
// a directory of theirs made a git repository first; `already` one that was a Project before they chose it.
export interface AddedProject { id: string; workerId: string; workerTitle: string; directory: string; name: string; demo: boolean; initialized: boolean; already: boolean }

// What the person's choice of a directory comes to: added as a project; or, with nothing done, a directory that is
// not a repository, which is made one only once they say so, or one inside a repository, whose top they can choose
// instead.
export type Adding =
  | { outcome: 'added'; project: AddedProject }
  | { outcome: 'notRepository'; workerId: string; directory: string }
  // `project` is the name of the Project the repository's top is already, where it is one.
  | { outcome: 'inside'; workerId: string; directory: string; top: string; project: string | null };

// What the store keeps of one item: `person` stays as they said; `seen` is what Frontier itself shows.
export interface ItemState { done: boolean; by: 'person' | 'agent' | 'seen'; at: number }
export interface Checklist { items: Record<string, ItemState>; current: string | null }

// The session the guide runs in, and what its agent was last told of itself.
export interface KeptSession { sessionId: string; agentSessionId: string | null; workerId: string; modelId: string; instructed: string | null }

// A git repository found on a worker; `project` is the name of the Project it is already, where it is one.
export interface FoundRepository { workerId: string; workerTitle: string; path: string; name: string; project: string | null }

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
