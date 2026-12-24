import type { Failure, MethodCallContext, Result, Session, Subscription, TranscriptEvent, Unavailable } from '../../../application';
import { type Agent, judgeAgent, models, runtimeOptions } from '../agent.ts';
import { instructions } from '../instructions.ts';
import { type Facts, itemIds, itemOf, projectBrief } from '../items.ts';
import { type AddedProject, type Ask, type Entry, type KeptSession, conversationPrefix, entryKey, isEntry, openCodeId, sessionKey } from '../shared.ts';
import { failure, text } from '../text.ts';
import { changeChecklist, loadChecklist } from './checklist.ts';

type Answer<T> = T | Failure | Unavailable;

export interface Pace {
  // How long after the transcript of a reply was lost as a connection dropped it is followed and read again.
  followMilliseconds: number;
  // How long the first reply waits for an agent that is still being installed, how long one waits once that was too
  // long, how long for an agent no Worker has told of yet, and how often it looks.
  installMilliseconds: number;
  againMilliseconds: number;
  toldMilliseconds: number;
  lookMilliseconds: number;
  // How long the agent may say and do nothing: before its first word or tool, between two, and while a tool runs.
  firstMilliseconds: number;
  betweenMilliseconds: number;
  toolMilliseconds: number;
  // How often a reply being written is kept, which is how often the surfaces see more of it.
  writeMilliseconds: number;
  // How long after the last reply the agent is stopped. Its conversation goes on when it is next asked.
  idleMilliseconds: number;
}
export const pace: Pace = { followMilliseconds: 2000, installMilliseconds: 60_000, againMilliseconds: 4000, toldMilliseconds: 20_000, lookMilliseconds: 1000, firstMilliseconds: 45_000, betweenMilliseconds: 45_000, toolMilliseconds: 180_000, writeMilliseconds: 120, idleMilliseconds: 20 * 60_000 };

// The reply being written, of which there is one at a time in an installation. stop() keeps what was written of it.
interface Running { key: string; stop(): Promise<void> }
let running: Running | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
// Since when the agent has been waited for, and null while it is there. One that cannot be installed, as without a
// network, is waited for once and not at every press.
let waitingSince: number | null = null;
// Replies are begun one after another, so two surfaces asking at once never both start the agent.
let queue: Promise<unknown> = Promise.resolve();

async function write(context: MethodCallContext, key: string, entry: Entry): Promise<void> {
  const written = await context.store.putJson({ key, value: entry });
  if (!written.ok) void context.logger.warn('A line of the conversation was not kept', { reason: written.message });
}

export function readAsk(input: Record<string, unknown>): Ask | null {
  const said = typeof input.text === 'string' ? input.text.trim().slice(0, 8000) : '';
  const item = typeof input.item === 'string' && itemIds.includes(input.item) ? input.item : undefined;
  const project = readProject(input.project);
  if (said === '' && item === undefined && project === undefined) return null;
  return {
    surfaceId: typeof input.surfaceId === 'string' ? input.surfaceId : '',
    surfaceTitle: typeof input.surfaceTitle === 'string' ? input.surfaceTitle : '',
    language: typeof input.language === 'string' ? input.language : 'en-US',
    text: said,
    ...(input.spoken === true ? { spoken: true } : {}),
    ...(item === undefined ? {} : { item }),
    ...(project === undefined ? {} : { project }),
  };
}

function readProject(value: unknown): AddedProject | undefined {
  const given = value as Partial<AddedProject> | null | undefined;
  if (typeof given !== 'object' || given === null) return undefined;
  const { id, workerId, workerTitle, directory, name } = given;
  if (![id, workerId, workerTitle, directory, name].every((each) => typeof each === 'string' && each !== '')) return undefined;
  return { id: id as string, workerId: workerId as string, workerTitle: workerTitle as string, directory: directory as string, name: name as string, demo: given.demo === true, initialized: given.initialized === true, already: given.already === true };
}

// The line the conversation shows for what was asked.
function asked(context: MethodCallContext, ask: Ask): Entry {
  const at = Date.now();
  const said = { at, surfaceId: ask.surfaceId, state: 'done' as const };
  if (ask.project !== undefined) return { ...said, who: 'picked', text: text(context, ask.project.demo ? 'picked.demo' : 'picked.repository', { name: ask.project.name }, ask.language) };
  if (ask.item !== undefined) return { ...said, who: 'picked', text: text(context, `items.${ask.item}.title`, {}, ask.language) };
  return { ...said, who: 'person', text: ask.text };
}

async function factsFor(context: MethodCallContext, ask: Ask): Promise<Facts> {
  const projects = await context.projects.list();
  return { surfaceId: ask.surfaceId, project: projects.ok ? projects.value[0]?.name ?? null : null };
}

// The whole prompt of one turn: what the agent is once, then where the person is and what is done, then what they
// said or pressed.
export async function promptOf(context: MethodCallContext, ask: Ask, first: boolean, interrupted = false): Promise<string> {
  const checklist = await loadChecklist(context);
  const state = itemIds.map((id) => `${id} (${text(context, `items.${id}.title`)}): ${checklist.items[id]?.done === true ? 'done' : 'not done'}`).join('; ');
  const facts = await factsFor(context, ask);
  const here = [
    `[From Frontier, not said by the person. Their screen is "${ask.surfaceTitle}", its id, for "target", is ${ask.surfaceId}. Their language is ${ask.language}.`,
    `Checklist: ${state}.`,
  ];
  if (interrupted) here.push('They stopped your last reply. What they had asked then is over: answer only what follows, and do not go back to it.');
  const item = ask.item === undefined ? undefined : itemOf(ask.item);
  if (item !== undefined) here.push(`The person picked the checklist item "${text(context, `items.${item.id}.title`)}", id ${item.id}. Your guidance for it:\n${item.brief(facts)}`);
  if (ask.project !== undefined) here.push(projectBrief(ask.surfaceId, ask.project));
  const said = ask.text === '' ? '' : ask.spoken === true ? `The person says, aloud and as it was heard: ${ask.text}` : `The person writes: ${ask.text}`;
  return [first ? instructions : '', `${here.join('\n')}]`, said].filter((part) => part !== '').join('\n\n');
}

// Whether the person stopped the reply before this one. The agent still holds what they had asked, and would answer it.
async function stoppedBefore(context: MethodCallContext, key: string): Promise<boolean> {
  const keys = await context.store.list(conversationPrefix);
  if (!keys.ok) return false;
  for (const before of keys.value.filter((each) => each < key).sort().reverse()) {
    const read = await context.store.getJson<unknown>(before);
    if (read.ok && isEntry(read.value) && read.value.who === 'guide') return read.value.stopped === true;
  }
  return false;
}

async function kept(context: MethodCallContext): Promise<KeptSession | null> {
  const read = await context.store.getJson<KeptSession>(sessionKey);
  return read.ok && read.value !== null && typeof read.value.sessionId === 'string' ? read.value : null;
}

// The instructions in short: an agent told others, by an earlier release of this Application, is told again.
const told = `${instructions.length}:${[...instructions].reduce((sum, character) => (sum * 31 + (character.codePointAt(0) ?? 0)) >>> 0, 7)}`;

async function openSession(context: MethodCallContext, workerId: string, modelId: string): Promise<Result<{ session: Session; first: boolean; record: KeptSession }>> {
  const before = await kept(context);
  const same = before !== null && before.workerId === workerId && before.modelId === modelId;
  if (before !== null) {
    const held = await context.sessions.get(before.sessionId);
    if (held.ok && held.value.isActive() && same) return { ok: true, value: { session: held.value, first: before.instructed !== told, record: before } };
    if (held.ok) await context.sessions.end(before.sessionId);
  }
  const options = { runtimeId: openCodeId, workerId, model: { modelId }, runtimeOptions };
  const resumed = same && before.agentSessionId !== null ? await context.sessions.create({ ...options, agentSessionId: before.agentSessionId }) : null;
  const created = resumed?.ok === true ? resumed : await context.sessions.create(options);
  if (!created.ok) return created;
  const instructed = resumed?.ok === true ? before?.instructed ?? null : null;
  const record: KeptSession = { sessionId: created.value.id, agentSessionId: created.value.agentSessionId() ?? (resumed?.ok === true ? before?.agentSessionId ?? null : null), workerId, modelId, instructed };
  await context.store.putJson({ key: sessionKey, value: record });
  return { ok: true, value: { session: created.value, first: instructed !== told, record } };
}

// A tool as the conversation tells it, where a person would want to know: what was opened.
export function stepOf(context: MethodCallContext, name: string, input: unknown, language?: string): string | null {
  const tool = name.slice(Math.max(name.lastIndexOf('.'), name.lastIndexOf('frontier_') + 'frontier_'.length - 1) + 1);
  const given = (typeof input === 'object' && input !== null ? input : {}) as { page?: { view?: string; tab?: string } };
  if (tool === 'open_page') {
    const { view = '', tab = '' } = given.page ?? {};
    if (view === 'models' && tab === 'usage') return text(context, 'step.usage', {}, language);
    return ['projects', 'sessions', 'devices', 'platform', 'settings'].includes(view) ? text(context, `step.${view}`, {}, language) : null;
  }
  if (tool === 'show_deck') return text(context, 'step.deck', {}, language);
  return null;
}

interface Reply { text: string; steps: string[]; problem: string; stopped: boolean }

// Sends one prompt and follows its turn to the end: the words as they come, the tools that show, and the reason
// where it fails. An agent that goes quiet is given up on, since OpenCode keeps trying a model that refuses it and
// says nothing meanwhile.
async function runTurn(context: MethodCallContext, session: Session, prompt: string, language: string, shown: (reply: Reply) => void, hold: (stop: () => Promise<void>) => void, at: Pace): Promise<Reply> {
  const reply: Reply = { text: '', steps: [], problem: '', stopped: false };
  const parts = new Map<string, string>();
  const tools = new Set<string>();
  let turnId: string | null = null;
  let heard = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let again: ReturnType<typeof setTimeout> | undefined;
  const subscriptions: Subscription[] = [];
  return new Promise((resolve) => {
    let over = false;
    let ending = false;
    const end = (): void => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      clearTimeout(again);
      for (const subscription of subscriptions) subscription.unsubscribe();
      resolve(reply);
    };
    const giveUp = async (): Promise<void> => {
      reply.problem = text(context, heard ? 'problem.went_quiet' : 'problem.no_answer', {}, language);
      if (turnId !== null) await session.cancel(turnId);
      end();
    };
    const wait = (): void => {
      if (ending) return;
      clearTimeout(timer);
      timer = setTimeout(() => void giveUp(), tools.size > 0 ? at.toolMilliseconds : heard ? at.betweenMilliseconds : at.firstMilliseconds);
    };
    hold(async () => {
      reply.stopped = true;
      if (turnId !== null) await session.cancel(turnId);
      end();
    });
    const take = (event: TranscriptEvent): void => {
      if (event.type === 'text') {
        heard = true;
        const before = parts.get(event.id) ?? '';
        parts.set(event.id, !event.partial && event.text !== null ? event.text : before + event.delta);
        reply.text = [...parts.values()].map((part) => part.trim()).filter((part) => part !== '').join('\n\n');
      } else if (event.type === 'thinking') {
        heard = true;
      } else if (event.type === 'tool_call') {
        heard = true;
        const step = event.partial ? null : stepOf(context, event.name, event.input, language);
        if (event.status === 'completed' && step !== null && !reply.steps.includes(step)) reply.steps.push(step);
        if (event.status === 'completed' || event.status === 'failed') tools.delete(event.callId);
        else tools.add(event.callId);
      } else if (event.type === 'tool_result') {
        tools.delete(event.callId);
      } else if (event.type === 'error') {
        reply.problem = event.message;
      }
    };
    const finish = (failed: boolean, error: string | null): void => {
      if (reply.problem === '' && failed && !reply.stopped) reply.problem = error ?? text(context, 'problem.failed', {}, language);
      // Its last words may still be on their way.
      ending = true;
      clearTimeout(timer);
      setTimeout(end, 150);
    };
    // What the history holds of this turn takes the place of what was heard of it, as a transcript followed again
    // hands over nothing from the gap. A turn that ended meanwhile ends the reply. An agent cannot replay while it
    // runs a turn: what was heard then stays, and what comes is heard.
    const readAgain = async (): Promise<void> => {
      const history = await session.transcript.history();
      if (over || !history.ok) return;
      let from = history.value.length - 1;
      while (from >= 0) {
        const event = history.value[from];
        if (event?.type === 'turn_start' && (turnId === null || event.turnId === turnId)) break;
        from -= 1;
      }
      if (from < 0) return;
      const told = history.value.slice(from + 1);
      parts.clear();
      tools.clear();
      for (const event of told) take(event);
      shown(reply);
      const done = told.find((event) => event.type === 'done');
      if (done?.type === 'done') finish(done.stopReason === null, null);
      else wait();
    };
    const follow = (): void => {
      const following = session.transcript.follow((event: TranscriptEvent) => {
        if (over) return;
        take(event);
        wait();
        shown(reply);
      });
      subscriptions.push(following);
      following.onLost?.((failure) => {
        if (over) return;
        if (!failure.retriable) {
          reply.problem = failure.message;
          end();
          return;
        }
        again = setTimeout(() => {
          if (over) return;
          follow();
          void readAgain();
        }, at.followMilliseconds);
      });
    };
    follow();
    subscriptions.push(session.watchTurns((event) => {
      if (event.type !== 'turn.finished' || (turnId !== null && event.turnId !== turnId)) return;
      finish(event.stopReason === null, event.error);
    }));
    wait();
    void session.prompt({ prompt }).then((sent) => {
      if (sent.ok) {
        turnId = sent.value.turnId;
        if (reply.stopped) void session.cancel(turnId);
        return;
      }
      reply.problem = sent.message;
      end();
    });
  });
}

// Whether the guide can answer, looked at until it can, it cannot, or it has been waited for long enough: a person who
// has just installed Frontier asks while OpenCode is still being installed.
async function agentFor(context: MethodCallContext, at: Pace, stopped: () => boolean, waiting: (reason: string) => Promise<void>): Promise<Result<Agent>> {
  const began = Date.now();
  let said = '';
  for (;;) {
    const [workers, runtime] = await Promise.all([context.workers.list(), context.runtimes.get(openCodeId)]);
    if (!workers.ok) return workers;
    const agent = judgeAgent(workers.value, runtime.ok ? runtime.value : null);
    const untold = agent.kind === 'missing' && (agent.what === 'opencode' || agent.what === 'worker');
    if (agent.kind !== 'waiting' && !untold) {
      waitingSince = null;
      return { ok: true, value: agent };
    }
    waitingSince ??= began;
    const until = Math.max(waitingSince + (untold ? at.toldMilliseconds : at.installMilliseconds), began + at.againMilliseconds);
    if (stopped() || Date.now() >= until) return { ok: true, value: agent };
    const reason = agent.kind === 'waiting' ? agent.reason : '';
    if (reason !== said) { said = reason; await waiting(reason); }
    await new Promise((resolve) => setTimeout(resolve, at.lookMilliseconds));
  }
}

function restAfter(context: MethodCallContext, milliseconds: number): void {
  clearTimeout(idle);
  idle = setTimeout(() => void (async () => {
    const before = await kept(context);
    if (before === null || running !== null) return;
    await context.sessions.end(before.sessionId);
  })(), milliseconds);
  (idle as { unref?: () => void }).unref?.();
}

// What the guide says where no agent answers: an item's written walkthrough, so the checklist works without one.
function written(context: MethodCallContext, ask: Ask): string {
  if (ask.project !== undefined) return text(context, ask.project.already ? 'written.already' : 'written.project', { name: ask.project.name, path: ask.project.directory, worker: ask.project.workerTitle }, ask.language);
  if (ask.item !== undefined) return text(context, `items.${ask.item}.steps`, {}, ask.language);
  return '';
}

async function answer(context: MethodCallContext, ask: Ask, key: string, at: Pace): Promise<void> {
  const entry: Entry = { who: 'guide', at: Date.now(), text: '', surfaceId: ask.surfaceId, state: 'writing' };
  const offer = ask.item === undefined ? undefined : itemOf(ask.item)?.offer;
  const finish = async (changes: Partial<Entry>): Promise<void> => {
    await write(context, key, { ...entry, ...changes });
  };
  const without = async (problem: string): Promise<void> => {
    const said = written(context, ask);
    await finish({ text: said, state: said === '' ? 'failed' : 'done', problem, retry: ask, ...(offer === undefined ? {} : { offer }) });
  };
  let stopped = false;
  let stop = async (): Promise<void> => { stopped = true; };
  let ended: () => void = () => undefined;
  const over = new Promise<void>((resolve) => { ended = resolve; });
  running = { key, stop: async () => { await stop(); await over; } };
  clearTimeout(idle);
  try {
    const judged = await agentFor(context, at, () => stopped, (reason) => write(context, key, { ...entry, waiting: reason === '' ? text(context, 'agent.listing', {}, ask.language) : reason }));
    if (stopped) return await finish({ state: 'done', stopped: true, retry: ask });
    if (!judged.ok) return await without(judged.message);
    const agent = judged.value;
    if (agent.kind === 'missing') return await without(text(context, `agent.missing.${agent.what}`, { models: models.map((model) => model.label).join(', ') }, ask.language));
    if (agent.kind === 'waiting') return await without(agent.reason === '' ? text(context, 'agent.listing', {}, ask.language) : agent.reason);
    const opened = await openSession(context, agent.workerId, agent.modelId);
    if (!opened.ok) return await without(opened.message);
    const { session, first, record } = opened.value;
    if (stopped) return await finish({ state: 'done', stopped: true, retry: ask });
    let due: ReturnType<typeof setTimeout> | undefined;
    let writing: Promise<void> = Promise.resolve();
    const reply = await runTurn(context, session, await promptOf(context, ask, first, await stoppedBefore(context, key)), ask.language, (soFar) => {
      if (due !== undefined) return;
      due = setTimeout(() => {
        due = undefined;
        writing = writing.then(() => write(context, key, { ...entry, text: soFar.text, steps: [...soFar.steps] }));
      }, at.writeMilliseconds);
    }, (cancel) => { stop = async () => { stopped = true; await cancel(); }; }, at);
    clearTimeout(due);
    await writing;
    const said = reply.text !== '';
    if (said) await context.store.putJson({ key: sessionKey, value: { ...record, instructed: told, agentSessionId: session.agentSessionId() ?? record.agentSessionId } });
    const offered = offer === undefined ? {} : { offer };
    const steps = reply.steps.length === 0 ? {} : { steps: reply.steps };
    if (reply.stopped) return await finish({ text: reply.text, state: 'done', stopped: true, retry: ask, ...steps, ...offered });
    if (reply.problem !== '') {
      if (said) return await finish({ text: reply.text, state: 'done', problem: reply.problem, retry: ask, ...steps, ...offered });
      return await without(reply.problem);
    }
    if (!said) return await finish({ text: written(context, ask) || text(context, 'problem.nothing_said', {}, ask.language), state: 'done', ...steps, ...offered });
    await finish({ text: reply.text, state: 'done', ...steps, ...offered });
  } finally {
    if (running?.key === key) running = null;
    ended();
    restAfter(context, at.idleMilliseconds);
  }
}

const personAlone = (context: MethodCallContext): Failure | null => (context.sessionId === null ? null : failure(text(context, 'error.person_alone'), false));

export async function send(context: MethodCallContext, input: Record<string, unknown>, at: Pace = pace): Promise<Answer<Record<string, unknown>>> {
  const refused = personAlone(context);
  if (refused !== null) return refused;
  const ask = readAsk(input);
  if (ask === null) return failure(text(context, 'error.nothing_sent'), false, 'text');
  const begun = queue.then(async (): Promise<Answer<Record<string, unknown>>> => {
    await running?.stop();
    if (typeof input.replaces === 'string' && input.replaces.startsWith(conversationPrefix)) await context.store.delete(input.replaces);
    else await write(context, entryKey(Date.now()), asked(context, ask));
    if (ask.item !== undefined) await changeChecklist(context, (checklist) => (checklist.current === ask.item ? checklist : { ...checklist, current: ask.item ?? null }));
    const key = entryKey(Date.now());
    await write(context, key, { who: 'guide', at: Date.now(), text: '', surfaceId: ask.surfaceId, state: 'writing' });
    void answer(context, ask, key, at);
    return { key };
  });
  queue = begun.catch(() => undefined);
  return begun;
}

export async function stopGuide(context: MethodCallContext): Promise<Answer<Record<string, unknown>>> {
  const refused = personAlone(context);
  if (refused !== null) return refused;
  await running?.stop();
  return {};
}

// A reply still being written when the Host stopped is never finished: what there is of it stays, and says so.
export async function openConversation(context: MethodCallContext): Promise<Answer<Record<string, unknown>>> {
  const refused = personAlone(context);
  if (refused !== null) return refused;
  const keys = await context.store.list(conversationPrefix);
  if (!keys.ok) return keys;
  for (const key of keys.value.slice(-4)) {
    if (running?.key === key) continue;
    const read = await context.store.getJson<unknown>(key);
    if (read.ok && isEntry(read.value) && read.value.state === 'writing' && running?.key !== key) {
      await write(context, key, { ...read.value, state: read.value.text === '' ? 'failed' : 'done', problem: text(context, 'problem.cut_off') });
    }
  }
  return { writing: running !== null };
}

export async function startAgain(context: MethodCallContext, input: Record<string, unknown>): Promise<Answer<Record<string, unknown>>> {
  const refused = personAlone(context);
  if (refused !== null) return refused;
  await running?.stop();
  const before = await kept(context);
  if (before !== null) await context.sessions.end(before.sessionId);
  const keys = await context.store.list(conversationPrefix);
  if (!keys.ok) return keys;
  await Promise.all([...keys.value, sessionKey].map((key) => context.store.delete(key)));
  if (input.checklist === true) {
    const cleared = await changeChecklist(context, () => ({ items: {}, current: null }));
    if (!cleared.ok) return cleared;
  }
  return {};
}

export const forPerson = <T>(run: (context: MethodCallContext, input: Record<string, unknown>) => Promise<Answer<T>>) =>
  async (context: MethodCallContext, input: Record<string, unknown>): Promise<Answer<T>> => personAlone(context) ?? run(context, input);
