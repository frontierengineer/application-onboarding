import type { PanelContext } from '../../../application';
import { type Agent, models } from '../agent.ts';
import { items } from '../items.ts';
import { type AddedProject, type Adding, type Entry, type FoundRepository, type Offer, applicationId, greetingKey, nameOf } from '../shared.ts';
import { text } from '../text.ts';
import { h, icon, info, onScreen, set } from './dom.ts';
import { presenceOf } from './presence.ts';
import type { Levels } from './sound.ts';
import { ask, watchAgent, watchConversation } from './state.ts';
import { guideCss } from './styles.ts';
import { Voice, type VoiceState } from './voice.ts';

const greetAgainMilliseconds = 3_000;

interface Line { element: HTMLLIElement; show(entry: Entry, last: boolean): void }

export function mountGuide(context: PanelContext): void {
  const t = (token: string, values: Record<string, string | number> = {}): string => text(context, token, values);
  const here = context.currentSurface.id;
  const call = <T = Record<string, unknown>>(method: string, input: Record<string, unknown> = {}) => context.methods.call<T>(applicationId, method, input);

  let agent: Agent | null = null;
  let entries: ReadonlyMap<string, Entry> = new Map();
  let loaded = false;
  // Replies written before this view was there are read, not heard.
  let heardUpTo = '';
  let busy = false;
  let aloud = context.surfacePreferences.get<boolean>('aloud', true);

  // ------------------------------------------------------------------ talking
  const voice = new Voice({
    transcription: context.speechTranscription,
    synthesis: context.speechSynthesis,
    language: context.currentSurface.language(),
    conversation: 'guide',
    t,
    send: (said) => void send({ text: said, spoken: true }),
    changed: (state) => showVoice(state),
    follow: async (utterance, heard) => {
      const followed = await context.methods.subscribe<Levels>(utterance.applicationId, 'follow-levels', { id: utterance.id }, heard);
      return () => { if (followed.ok) followed.value.unsubscribe(); };
    },
  });

  const send = async (what: Record<string, unknown>): Promise<boolean> => {
    voice.hush();
    const refused = await ask(context, what);
    say(refused ?? '');
    return refused === null;
  };

  // ------------------------------------------------------------------ the parts
  const alert = h('p', { class: 'problem', role: 'alert', hidden: true });
  const say = (problem: string): void => {
    alert.textContent = problem;
    alert.hidden = problem === '';
  };

  const list = h('ol', { role: 'log', 'aria-label': t('guide.conversation') });
  const scroller = h('div', { class: 'lines' }, list);

  const aloudButton = h('button', { type: 'button', 'data-variant': 'ghost' });
  const againButton = h('button', { type: 'button', 'data-variant': 'ghost', 'aria-label': t('guide.again'), ...info(t('guide.again'), t('guide.again_info')) }, icon('again'));

  const heard = h('p', { class: 'heard', 'aria-live': 'polite' });
  const field = h('textarea', { rows: '1', 'aria-label': t('guide.write'), placeholder: t('guide.placeholder'), ...info(t('guide.write'), t('guide.write_info')) });
  const talkButton = h('button', { type: 'button', class: 'talk', ...info(t('guide.talk'), t('guide.talk_info')) }, icon('talk'), t('guide.talk'));
  const sendButton = h('button', { type: 'submit', 'data-variant': 'primary', 'aria-label': t('guide.send'), ...info(t('guide.send'), t('guide.send_info')) }, icon('send'));
  const stopButton = h('button', { type: 'button', hidden: true, 'aria-label': t('guide.stop'), ...info(t('guide.stop'), t('guide.stop_info')) }, icon('stop'));
  const composer = h('form', {}, h('frontier-card' as 'div', { class: 'composer' }, field, h('div', { class: 'row' }, talkButton, heard, stopButton, sendButton)));

  const note = h('div', { class: 'note' });
  const presence = presenceOf(() => voice.level(), (message) => void context.logger.warn(message));

  document.head.append(h('style', {}, guideCss));
  const main = h('main', { class: 'guide', 'data-new': '' },
    h('header', {}, h('h1', {}, t('guide.title')), aloudButton, againButton), presence.element, scroller, h('div', { class: 'note' }, alert), composer, note);
  document.body.append(main);

  // ------------------------------------------------------------------ the greeting
  // The Application's own words, the first thing in the conversation: nothing is sent to a model for them.
  const beginButton = h('button', { type: 'button', ...info(t('guide.begin'), t('guide.begin_info')) }, t('guide.begin'));
  const greeting = h('li', { class: 'line', 'data-who': 'guide' }, h('p', { class: 'words' }, t('greeting')), beginButton);
  list.append(greeting);

  // It is spoken once in an installation, by the surface that claims it, as soon as there is a voice, unless the
  // person has begun by then.
  const greet = async (): Promise<void> => {
    if (ended || !aloud || entries.size > 0) return;
    const again = (): void => { greetTimer = setTimeout(() => void greet(), greetAgainMilliseconds); };
    if (!loaded || await voice.ready() !== null || !await onScreen()) return again();
    const claimed = await context.store.putJsonEntry({ key: greetingKey, value: { at: Date.now(), surfaceId: here }, revision: null });
    if (!claimed.ok || entries.size > 0 || ended) return;
    if (await voice.offer(greetingKey, t('greeting'))) return;
    await context.store.delete(greetingKey);
    again();
  };
  let greetTimer: ReturnType<typeof setTimeout> | undefined;
  let ended = false;

  // ------------------------------------------------------------------ the lines
  const lines = new Map<string, Line>();

  const offerOf = (kind: Offer): HTMLElement => {
    const answer = h('div', { class: 'offer' });
    const said = h('small', { role: 'status' });
    // What the person can press of what the last press came to: a folder to make a repository, or a repository's top.
    const next = h('div', { class: 'buttons' });
    const all = (): HTMLButtonElement[] => [...answer.querySelectorAll('button')];
    const choose = async (button: HTMLButtonElement, run: () => Promise<void>): Promise<void> => {
      const pressable = all();
      for (const each of pressable) each.disabled = true;
      set(button, { 'aria-busy': 'true' });
      await run();
      set(button, { 'aria-busy': null });
      for (const each of pressable) each.disabled = false;
    };
    const offered = (label: string, about: string, run: () => Promise<void>): HTMLButtonElement => {
      const button = h('button', { type: 'button', ...info(label, about) }, label);
      button.addEventListener('click', () => void choose(button, run));
      return button;
    };
    // Adds the directory as a project, or says what it is and offers what can be done with it.
    const add = async (workerId: string, directory: string, initialize = false): Promise<void> => {
      next.replaceChildren();
      said.textContent = t('offer.adding');
      const adding = await call<Adding>('add-project', { workerId, directory, initialize });
      if (!adding.ok) { said.textContent = adding.message; return; }
      const outcome = adding.value;
      if (outcome.outcome === 'added') {
        said.textContent = '';
        await send({ project: outcome.project });
      } else if (outcome.outcome === 'notRepository') {
        said.textContent = t('offer.not_repository', { path: outcome.directory });
        next.replaceChildren(offered(t('offer.initialize'), t('offer.initialize_info', { path: outcome.directory }), () => add(workerId, outcome.directory, true)));
      } else {
        const known = outcome.project;
        said.textContent = known === null ? t('offer.inside', { path: outcome.directory, top: outcome.top }) : t('offer.inside_project', { path: outcome.directory, top: outcome.top, name: known });
        const about = known === null ? t('offer.use_top_info', { path: outcome.top }) : t('offer.pick_project_info', { name: known });
        next.replaceChildren(offered(t('offer.use_top', { name: nameOf(outcome.top) }), about, () => add(workerId, outcome.top)));
      }
    };
    const demo = h('button', { type: 'button', 'data-variant': 'primary', ...info(t('offer.demo'), t('offer.demo_info')) }, t('offer.demo'));
    const find = h('button', { type: 'button', ...(kind === 'repositories' ? { 'data-variant': 'primary' } : {}), ...info(t('offer.find'), t('offer.find_info')) }, t('offer.find'));
    const buttons = kind === 'project' ? [demo, find] : [find];
    demo.addEventListener('click', () => void choose(demo, async () => {
      next.replaceChildren();
      said.textContent = t('offer.making');
      const made = await call<AddedProject>('make-demo');
      if (!made.ok) { said.textContent = made.message; return; }
      said.textContent = '';
      await send({ project: made.value });
    }));
    find.addEventListener('click', () => void choose(find, async () => {
      next.replaceChildren();
      said.textContent = t('offer.looking');
      const found = await call('find-repositories');
      if (!found.ok) { said.textContent = found.message; return; }
      const { repositories, skipped, problems } = found.value as { repositories: FoundRepository[]; skipped: boolean; problems: string[] };
      const many = new Set(repositories.map((repository) => repository.workerId)).size > 1;
      said.textContent = [repositories.length === 0 ? t('offer.none') : t('offer.choose'), skipped ? t('offer.skipped') : '', ...problems].filter((part) => part !== '').join(' ');
      results.replaceChildren(...repositories.map((repository) => {
        const known = repository.project === null ? [] : [h('frontier-badge' as 'span', {}, t('offer.already'))];
        const about = repository.project === null ? t('offer.pick_info') : t('offer.pick_project_info', { name: repository.project });
        const named = h('span', { class: 'name' }, h('span', {}, repository.name), ...known);
        const pick = h('button', { type: 'button', ...info(repository.name, about) }, named, h('small', {}, many ? `${repository.workerTitle} · ${repository.path}` : repository.path));
        pick.addEventListener('click', () => void choose(pick, () => add(repository.workerId, repository.path)));
        return h('li', {}, pick);
      }));
    }));
    const results = h('ul', { 'aria-label': t('offer.found') });
    answer.append(h('div', { class: 'buttons' }, ...buttons), said, next, results);
    return answer;
  };

  const lineOf = (key: string, entry: Entry): Line => {
    const element = h('li', { class: 'line', 'data-who': entry.who });
    const words = h('p', { class: 'words' });
    const held = h('small', { class: 'held' });
    const steps = h('div', { class: 'steps' });
    const problem = h('p', { class: 'problem' });
    const retry = h('button', { type: 'button', hidden: true, ...info(t('guide.retry'), t('guide.retry_info')) }, t('guide.retry'));
    let asked: Entry['retry'];
    retry.addEventListener('click', () => void (async () => {
      retry.disabled = true;
      if (asked !== undefined) await send({ ...asked, surfaceId: here, replaces: key });
      retry.disabled = false;
    })());
    let offer: HTMLElement | null = null;
    element.append(words, held, steps, problem, retry);
    return {
      element,
      show: (now, last) => {
        if (words.textContent !== now.text) words.textContent = now.text;
        words.hidden = now.text === '';
        held.textContent = now.state === 'writing' && now.text === '' ? now.waiting ?? t('guide.thinking') : now.stopped === true ? t('guide.stopped') : '';
        held.hidden = held.textContent === '';
        const done = now.steps ?? [];
        if (steps.childElementCount !== done.length) steps.replaceChildren(...done.map((step) => h('small', {}, icon('check'), step)));
        steps.hidden = done.length === 0;
        problem.textContent = now.problem ?? '';
        // Under an older reply it says nothing the newest does not.
        problem.hidden = (now.problem ?? '') === '' || (!last && now.text !== '');
        asked = now.retry;
        retry.hidden = !last || now.retry === undefined || now.state === 'writing';
        if (now.offer !== undefined && last && now.state !== 'writing') {
          if (offer === null) { offer = offerOf(now.offer); element.append(offer); }
        } else if (offer !== null) {
          offer.remove();
          offer = null;
        }
      },
    };
  };

  // The newest line stays in view as lines grow, as the panel changes size and as its deck is shown again, until the
  // person scrolls up, and again once they scroll back down.
  let following = true;
  scroller.addEventListener('scroll', () => {
    if (scroller.clientHeight > 0) following = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  });
  const follow = (): void => { if (following) scroller.scrollTop = scroller.scrollHeight; };
  const sizes = new ResizeObserver(follow);
  sizes.observe(scroller);
  sizes.observe(list);

  const conversation = watchConversation(context, (now) => {
    entries = now;
    const keys = [...now.keys()];
    if (!loaded) { loaded = true; heardUpTo = keys.at(-1) ?? ''; }
    for (const [key, line] of lines) if (!now.has(key)) { line.element.remove(); lines.delete(key); }
    let before: Element = greeting;
    for (const [key, entry] of now) {
      let line = lines.get(key);
      if (line === undefined) { line = lineOf(key, entry); lines.set(key, line); }
      if (before.nextElementSibling !== line.element) before.after(line.element);
      before = line.element;
      line.show(entry, key === keys.at(-1));
    }
    const last = keys.at(-1);
    const newest = last === undefined ? undefined : now.get(last);
    busy = newest?.who === 'guide' && newest.state === 'writing';
    stopButton.hidden = !busy;
    set(list, { 'data-writing': busy ? '' : null });
    againButton.hidden = now.size === 0;
    beginButton.hidden = now.size > 0;
    set(main, { 'data-new': now.size === 0 ? '' : null });
    showPresence();
    if (aloud && last !== undefined && last > heardUpTo && newest?.who === 'guide' && newest.surfaceId === here && newest.text !== '') {
      voice.say(last, newest.text, newest.state !== 'writing');
    }
    follow();
  });

  // ------------------------------------------------------------------ what the person does
  const submit = async (): Promise<void> => {
    const said = field.value.trim();
    if (said === '') return;
    field.value = '';
    if (!await send({ text: said })) field.value = said;
  };
  composer.addEventListener('submit', (event) => { event.preventDefault(); void submit(); });
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    void submit();
  });
  beginButton.addEventListener('click', () => void (async () => {
    beginButton.disabled = true;
    await send({ item: items[0]?.id });
    beginButton.disabled = false;
  })());
  stopButton.addEventListener('click', () => { voice.hush(); void call('stop'); });
  talkButton.addEventListener('click', () => (voice.state().listening === 'off' ? void voice.listen() : voice.rest()));
  aloudButton.addEventListener('click', () => {
    aloud = !aloud;
    context.surfacePreferences.set('aloud', aloud);
    if (aloud) heardUpTo = [...entries.keys()].at(-1) ?? heardUpTo;
    else voice.hush();
    showAloud();
  });
  againButton.addEventListener('click', () => void (async () => {
    const sure = await context.modals.confirm({ title: t('again.title'), message: t('again.message'), confirmLabel: t('again.confirm') });
    if (!sure.ok || !sure.value) return;
    voice.hush();
    const cleared = await call('start-again', {});
    say(cleared.ok ? '' : cleared.message);
  })());

  // ------------------------------------------------------------------ what it says of itself
  function showAloud(): void {
    aloudButton.replaceChildren(icon(aloud ? 'voice' : 'muted'));
    set(aloudButton, { 'aria-pressed': String(aloud), 'aria-label': t('guide.aloud'), 'data-info-title': t('guide.aloud'), 'data-info': t(aloud ? 'guide.aloud_on' : 'guide.aloud_off') });
  }

  function showPresence(): void {
    const { listening, speaking } = voice.state();
    presence.show(listening === 'hearing' ? 'hearing' : speaking ? 'speaking' : busy ? 'thinking' : listening === 'listening' ? 'listening' : 'idle');
  }

  function showVoice(state: VoiceState): void {
    showPresence();
    set(talkButton, { 'aria-pressed': String(state.listening !== 'off'), 'data-listening': state.listening });
    const shown = state.heard !== '' ? state.heard : state.problem !== '' ? state.problem : state.listening === 'starting' ? t('voice.starting') : state.listening !== 'off' ? t('voice.listening') : '';
    heard.textContent = shown;
    set(heard, { 'data-words': state.heard === '' ? null : '' });
  }

  function showAgent(): void {
    if (agent === null) return;
    const model = agent.kind === 'ready' ? agent.model : models[0]?.label ?? '';
    const state = agent.kind === 'ready' ? t('note.model', { model })
      : agent.kind === 'waiting' ? `${t('note.waiting')} ${agent.reason === '' ? t('agent.listing') : agent.reason}`
        : t(`agent.missing.${agent.what}`, { models: models.map((each) => each.label).join(', ') });
    note.replaceChildren(h('details', {}, h('summary', { ...info(t('note.what'), t('note.what_info')) }, state), h('p', {}, t('note.sent', { model }))));
  }

  const agents = watchAgent(context, (now) => { agent = now; showAgent(); });
  context.lifecycle.onUnmount(() => {
    ended = true;
    clearTimeout(greetTimer);
    conversation.stop();
    agents.stop();
    voice.end();
    presence.stop();
  });

  showAloud();
  againButton.hidden = true;
  void call('open-conversation');
  void greet();
}
