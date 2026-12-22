import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { models, runtimeOptions } from '../src/agent.ts';
import { completeItem } from '../src/host/checklist.ts';
import { openConversation, send, startAgain, stepOf, stopGuide } from '../src/host/guide.ts';
import { instructions } from '../src/instructions.ts';
import { items } from '../src/items.ts';
import { openCodeId } from '../src/shared.ts';
import { conversation, finished, installation, quick, words } from './installation.ts';

const at = { surfaceId: 'desk', surfaceTitle: 'Desk', language: 'en-US' };

test('a picked item is told to the agent with its guidance, and the reply, what it opened and what can be pressed are kept for every surface', async () => {
  const self = installation();
  self.agent = ({ says, ends }) => {
    says({ type: 'text', id: 'a', delta: 'A project is ', text: null, partial: true });
    says({ type: 'text', id: 'a', delta: 'a repository.', text: 'A project is a repository.', partial: false });
    says({ type: 'tool_call', callId: 'c', name: 'frontier_frontier_open_page', input: { target: 'desk', page: { view: 'projects' } }, status: 'completed', partial: false });
    ends();
  };
  const sent = await send(self.context, { ...at, item: 'project' }, quick);
  assert.ok('key' in sent);
  const reply = await finished(self);
  assert.deepEqual(conversation(self).map(({ who, text, state }) => [who, text, state]), [
    ['picked', 'Add your first project', 'done'],
    ['guide', 'A project is a repository.', 'done'],
  ]);
  assert.deepEqual([reply.steps, reply.offer, reply.surfaceId, reply.problem], [['Opened Projects'], 'project', 'desk', undefined]);
  assert.deepEqual(self.created, [{ runtimeId: openCodeId, workerId: 'w1', model: { modelId: models[0]?.id }, runtimeOptions }]);
  assert.match(self.prompts[0] ?? '', /^You are the onboarding agent of Frontier/);
  assert.match(self.prompts[0] ?? '', /its id, for "target", is desk[\s\S]*The person picked the checklist item "Add your first project", id project/);
});

test('a project added as the person pressed is told to the agent, which opens Projects on it and adds nothing itself, and without an agent it is written out', async () => {
  const self = installation();
  self.projects.push({ id: 'p1', name: 'site', workerId: 'w1', directory: '/home/me/site', base: 'main', setupCommands: [], teardownCommands: [], runCommands: [], sparsePaths: [], problem: null, workspaces: [] });
  const project = { id: 'p1', workerId: 'w1', workerTitle: 'Study computer', directory: '/home/me/site', name: 'site', demo: false, initialized: false, already: false };
  await send(self.context, { ...at, project }, quick);
  await finished(self);
  assert.deepEqual(conversation(self)[0], { at: conversation(self)[0]?.at, surfaceId: 'desk', state: 'done', who: 'picked', text: 'Use site' });
  assert.match(self.prompts[0] ?? '', /chose their repository on Study computer, at \/home\/me\/site\. It is added as the project "site"/);
  assert.match(self.prompts[0] ?? '', /open_page with \{"target":"desk","page":\{"view":"projects","itemId":"p1"\}\}/);
  assert.doesNotMatch(self.prompts[0] ?? '', /create_project|create_workspace/);
  assert.equal(String(runtimeOptions.frontierTools).includes('create_'), false, 'the guide has no tool that adds anything');

  const none = installation();
  none.options = ['frontierTools'];
  await send(none.context, { ...at, project: { ...project, demo: true, name: 'frontier-demo', directory: '/home/me/frontier-demo' } }, quick);
  const written = await finished(none);
  assert.deepEqual([conversation(none)[0]?.text, written.text], ['Make a demo repository: frontier-demo', words['written.project']?.replace('{name}', 'frontier-demo').replace('{path}', '/home/me/frontier-demo').replace('{worker}', 'Study computer')]);

  const known = installation();
  known.options = ['frontierTools'];
  await send(known.context, { ...at, project: { ...project, already: true } }, quick);
  const named = await finished(known);
  assert.equal(named.text, words['written.already']?.replace('{name}', 'site').replace('{path}', '/home/me/site').replace('{worker}', 'Study computer'), 'one that was a project already is not said to be one now');
  assert.match(String(named.text), /^The project site is there already, from \/home\/me\/site on Study computer\. Press Projects at the top to see it: /, 'it is named as the project it is, the dictionary name in lowercase');
});

test('the conversation goes on in one session, its instructions given once, and takes up where it was after it rested', async () => {
  const self = installation();
  await send(self.context, { ...at, text: 'Hello' }, quick);
  await finished(self);
  await send(self.context, { ...at, text: 'What is a deck?', spoken: true }, quick);
  await finished(self, 2);
  assert.equal(self.created.length, 1);
  assert.doesNotMatch(self.prompts[1] ?? '', /You are the onboarding agent/);
  assert.match(self.prompts[1] ?? '', /The person says, aloud and as it was heard: What is a deck\?$/);
  await self.context.sessions.end('s1');
  await send(self.context, { ...at, text: 'Go on' }, quick);
  await finished(self, 3);
  assert.equal(self.created[1]?.agentSessionId, 'agent-1');
  assert.doesNotMatch(self.prompts[2] ?? '', /You are the onboarding agent/);
});

test('where OpenCode is too old to hold the guide to its limits no session is started, and the item is written out with the reason', async () => {
  const self = installation();
  self.options = ['frontierTools'];
  await send(self.context, { ...at, item: 'devices' }, quick);
  const reply = await finished(self);
  assert.deepEqual([reply.text, reply.problem, reply.state], [words['items.devices.steps'], words['agent.missing.outdated'], 'done']);
  assert.equal(self.created.length, 0);
  assert.deepEqual((reply.retry as { item: string }).item, 'devices');
});

test('a model other than the ones the person is told of is never used', async () => {
  const self = installation();
  self.models = ['opencode/glm-5.3-flash-free', 'anthropic/claude-opus-5-5'];
  await send(self.context, { ...at, text: 'Hello' }, quick);
  const reply = await finished(self);
  assert.match(String(reply.problem), /none of the free models the guide uses here: DeepSeek V4\.1 Flash, Hy4 Flash/);
  assert.deepEqual([reply.state, reply.text, self.created.length], ['failed', '', 0]);
});

test('asked while OpenCode is still being installed, the reply says what it waits for and comes once it can', async () => {
  const self = installation();
  self.models = null;
  await send(self.context, { ...at, text: 'Hello' }, quick);
  setTimeout(() => { self.models = models.map((model) => model.id); self.ready = false; self.reason = 'Installing OpenCode on this worker.'; }, 25);
  await new Promise((resolve) => setTimeout(resolve, 90));
  assert.deepEqual(conversation(self).at(-1)?.waiting, 'Installing OpenCode on this worker.');
  self.ready = true;
  const reply = await finished(self);
  assert.deepEqual([reply.text, reply.waiting, reply.problem], ['Hello.', undefined, undefined]);
});

test('an agent that never comes is waited for once, and hardly at all after that until it has been there', async () => {
  const self = installation();
  self.ready = false;
  self.reason = 'npm cannot reach its registry.';
  const timed = async (item: string, number: number): Promise<number> => {
    const began = Date.now();
    await send(self.context, { ...at, item }, quick);
    const reply = await finished(self, number);
    assert.deepEqual([reply.text, reply.problem], [words[`items.${item}.steps`], 'npm cannot reach its registry.']);
    return Date.now() - began;
  };
  const first = await timed('usage', 1);
  const second = await timed('devices', 2);
  assert.ok(first >= quick.installMilliseconds && second < quick.installMilliseconds / 2, `${first} ms, then ${second} ms`);
  self.ready = true;
  await send(self.context, { ...at, text: 'Hello' }, quick);
  assert.equal((await finished(self, 3)).problem, undefined);
  self.ready = false;
  assert.ok(await timed('usage', 4) >= quick.installMilliseconds);
  const none = installation();
  none.models = null;
  await send(none.context, { ...at, text: 'Hello' }, quick);
  assert.equal((await finished(none)).problem, words['agent.missing.opencode']);
});

test('a model that says nothing is given up on, its turn canceled, and the same is asked again when the person presses', async () => {
  const self = installation();
  self.agent = () => undefined;
  await send(self.context, { ...at, item: 'chat' }, quick);
  const reply = await finished(self);
  assert.deepEqual([reply.text, reply.problem], [words['items.chat.steps'], words['problem.no_answer']]);
  assert.deepEqual(self.canceled, ['s1-turn-1']);
  const key = [...self.store.keys()].filter((each) => each.startsWith('conversation/')).sort().at(-1);
  self.agent = ({ says, ends }) => { says({ type: 'text', id: 'b', delta: 'Here we go.', text: null, partial: true }); ends(); };
  await send(self.context, { ...(reply.retry as Record<string, unknown>), replaces: key }, quick);
  const again = await finished(self);
  assert.equal(again.text, 'Here we go.');
  assert.deepEqual(conversation(self).map(({ who }) => who), ['picked', 'guide']);
});

test("a turn that fails says why in the agent's own words, keeping what was said before", async () => {
  const self = installation();
  self.agent = ({ says, ends }) => { says({ type: 'text', id: 'a', delta: 'I am open', text: null, partial: true }); ends(null, 'Free usage limit reached.'); };
  await send(self.context, { ...at, text: 'Hello' }, quick);
  const reply = await finished(self);
  assert.deepEqual([reply.text, reply.problem, reply.state], ['I am open', 'Free usage limit reached.', 'done']);
});

test('a reply whose transcript is lost as its Worker drops is followed again and read from the history: what was said meanwhile is kept, and a turn that ended meanwhile ends the reply', async () => {
  const self = installation();
  self.agent = ({ says, ends, drops }) => {
    says({ type: 'text', id: 'a', delta: 'A project is ', text: null, partial: true });
    drops();
    says({ type: 'text', id: 'a', delta: 'a repository.', text: 'A project is a repository.', partial: false });
    says({ type: 'tool_call', callId: 'c', name: 'frontier_frontier_open_page', input: { target: 'desk', page: { view: 'projects' } }, status: 'completed', partial: false });
    ends();
  };
  await send(self.context, { ...at, item: 'project' }, quick);
  const reply = await finished(self);
  assert.deepEqual([reply.text, reply.steps, reply.problem, self.canceled], ['A project is a repository.', ['Opened Projects'], undefined, []]);

  self.agent = ({ says, ends, drops }) => {
    says({ type: 'text', id: 'b', delta: 'Half a ', text: null, partial: true });
    drops();
    setTimeout(() => {
      says({ type: 'text', id: 'b', delta: 'thought.', text: 'Half a thought.', partial: false });
      ends();
    }, 40);
  };
  await send(self.context, { ...at, text: 'And then?' }, quick);
  const later = await finished(self, 2);
  assert.deepEqual([later.text, later.problem], ['Half a thought.', undefined], 'a turn still running is heard to its end by the transcript followed again');

  self.agent = ({ says, drops }) => {
    says({ type: 'text', id: 'c', delta: 'Cut', text: null, partial: true });
    drops(false);
  };
  await send(self.context, { ...at, text: 'Once more' }, quick);
  const cut = await finished(self, 3);
  assert.deepEqual([cut.text, cut.problem], ['Cut', 'The Worker dropped.'], 'a loss that cannot be tried again ends the reply with its reason');
});

test('stopping keeps what was said, and saying something else meanwhile stops it too', async () => {
  const self = installation();
  self.agent = ({ says }) => says({ type: 'text', id: 'a', delta: 'One thing', text: null, partial: true });
  const unhurried = { ...quick, betweenMilliseconds: 5000 };
  await send(self.context, { ...at, text: 'Hello' }, unhurried);
  await new Promise((resolve) => setTimeout(resolve, 40));
  await stopGuide(self.context);
  assert.deepEqual([(await finished(self)).text, (await finished(self)).problem], ['One thing', undefined]);
  await send(self.context, { ...at, text: 'Tell me' }, unhurried);
  await new Promise((resolve) => setTimeout(resolve, 40));
  self.agent = ({ says, ends }) => { says({ type: 'text', id: 'b', delta: 'Another.', text: null, partial: true }); ends(); };
  await send(self.context, { ...at, text: 'No, this' }, unhurried);
  assert.equal((await finished(self, 3)).text, 'Another.');
  assert.deepEqual(conversation(self).map(({ state }) => state), ['done', 'done', 'done', 'done', 'done', 'done']);
  assert.deepEqual(conversation(self).map(({ stopped, retry }) => [stopped, (retry as { text?: string } | undefined)?.text]), [[undefined, undefined], [true, 'Hello'], [undefined, undefined], [true, 'Tell me'], [undefined, undefined], [undefined, undefined]]);
  await send(self.context, { ...at, text: 'And this' }, unhurried);
  await finished(self, 4);
  assert.deepEqual(self.prompts.map((prompt) => prompt.includes('They stopped your last reply.')), [false, true, true, false], 'the agent is told to leave what it was asked then, once');
});

test('a reply cut off by a restart says so, and starting again clears the conversation alone', async () => {
  const self = installation();
  self.store.set('conversation/000000000000005', { who: 'guide', at: 5, text: 'Half', surfaceId: 'desk', state: 'writing' });
  self.store.set('checklist', { items: { usage: { done: true, by: 'person', at: 1 } }, current: null });
  await openConversation(self.context);
  assert.deepEqual([conversation(self)[0]?.state, conversation(self)[0]?.problem], ['done', words['problem.cut_off']]);
  await startAgain(self.context, {});
  assert.deepEqual([...self.store.keys()], ['checklist']);
});

test("an agent can check an item off and nothing else here: the person's side is refused to it, its own session's as well", async () => {
  const self = installation();
  const agent = { ...self.context, sessionId: 'some-session' };
  for (const refused of [await send(agent, { ...at, text: 'Hello' }, quick), await stopGuide(agent), await startAgain(agent, {}), await openConversation(agent)]) {
    assert.deepEqual(refused, { ok: false, message: words['error.person_alone'], retriable: false });
  }
  assert.deepEqual(await completeItem(agent, { item: 'decks' }), { item: 'decks', done: true, next: 'Install an application' });
  assert.equal(self.prompts.length, 0);
});

test('Frontier\'s pages and controls are named by the labels Frontier draws on them, and opened by the names it has for them', () => {
  const top = ['Projects', 'Sessions', 'Devices', 'Platform', 'Usage', 'Settings'];
  const briefs = items.map((item) => item.brief({ surfaceId: 'SURFACE', project: 'site' }));
  const said = [instructions, ...Object.values(words), ...briefs].join('\n');
  assert.match(instructions, /the buttons at the top open pages: Projects, Sessions, Devices, Platform, Usage, Settings\./);
  for (const [phrase, page] of said.matchAll(/\b(?:[Pp]ress|[Oo]pen) (\w+) at the top/g)) assert.ok(top.includes(page ?? ''), phrase);
  assert.doesNotMatch(said, /\bApplications shows|\bin Applications\b|\bBrowse(?! the Registry)\b/);
  assert.match(words['agent.missing.opencode'] ?? '', /Platform shows whether it is installed, and Browse the Registry there has it\./);
  assert.match(words['agent.missing.outdated'] ?? '', /Platform's Updates has OpenCode's, and Settings' About has Frontier's\.$/);
  assert.match(words['items.install.steps'] ?? '', /^Press Platform at the top, then Browse the Registry\./);
  for (const brief of briefs) for (const [, view] of brief.matchAll(/"view":"(\w+)"/g)) assert.ok(['projects', 'devices', 'usage', 'platform', 'settings'].includes(view ?? ''), view);
  assert.match(briefs.join('\n'), /"page":\{"view":"platform","tab":"browse_applications"\}/);
  const { context } = installation();
  assert.deepEqual(['platform', 'applications'].map((view) => stepOf(context, 'frontier_frontier_open_page', { page: { view } })), ['Opened Platform', null]);
});

test('the panels explain nothing in paragraphs: each control, and each panel, says what it does in one sentence of info text', async () => {
  const infos = Object.entries(words).filter(([token]) => /_info$|^guide\.aloud_(on|off)$/.test(token));
  assert.ok(infos.length > 10);
  for (const [token, said] of infos) assert.deepEqual(said.split(/(?<=[.!?])\s+(?=\p{Lu})/u), [said], token);
  assert.deepEqual(['checklist.lead', 'note.without'].filter((token) => token in words), [], 'no paragraph says how the checklist goes, or that it works without the guide');
  const { readFileSync } = await import('node:fs');
  const contributions = JSON.parse(readFileSync(new URL('../contributions.json', import.meta.url), 'utf8')) as { surface: { panels: { title: string; description: string }[] } };
  for (const panel of contributions.surface.panels) assert.deepEqual(panel.description.split(/(?<=[.!?])\s+(?=\p{Lu})/u), [panel.description], panel.title);
});

test('every item has its words and a guidance that names the surface wherever it opens something, and no word is missing or left over', async () => {
  for (const item of items) {
    for (const part of ['title', 'summary', 'steps']) assert.ok(words[`items.${item.id}.${part}`], `${item.id}.${part}`);
    const brief = item.brief({ surfaceId: 'SURFACE', project: null });
    if (/open_page|show_deck/.test(brief)) assert.match(brief, /"target":"SURFACE"/);
  }
  const { readFileSync, readdirSync } = await import('node:fs');
  const root = new URL('..', import.meta.url).pathname;
  const source = ['src', 'src/host', 'src/view'].flatMap((directory) => readdirSync(`${root}${directory}`).filter((file) => file.endsWith('.ts')).map((file) => readFileSync(`${root}${directory}/${file}`, 'utf8'))).join('\n') + readFileSync(`${root}contributions.json`, 'utf8');
  const built = /^(items|step|agent\.missing|picked|problem|guide\.aloud_)/;
  const unused = Object.keys(words).filter((token) => !built.test(token) && !source.includes(`'${token}'`));
  assert.deepEqual(unused, []);
  const named = [...source.matchAll(/\bt\('([a-z_.]+)'|text\(context, '([a-z_.]+)'/g)].map((match) => match[1] ?? match[2] ?? '');
  assert.deepEqual([...new Set(named)].filter((token) => words[token] === undefined), []);
});

test('a status, a refusal and a failure say what is and nothing of what to do, the composer holds no placeholder, and the guide\'s own words stay the guide\'s', () => {
  const said = {
    'voice.listening': 'Listening.',
    'voice.rested': "The microphone was turned off after a few minutes of quiet, and Talk opens it again.",
    'voice.no_listening': "Talking does not work yet: {reason} You can type instead.",
    'agent.missing.outdated': "The guide needs the newest Frontier and the newest OpenCode application; Platform's Updates has OpenCode's, and Settings' About has Frontier's.",
    'problem.no_answer': "The free model did not answer. It gives away only so much, and that may be used up for now. Trying again in a while can work.",
    'offer.choose': 'Choosing one adds it as a project, and changes nothing in it.',
    'offer.skipped': 'Documents, Desktop and Downloads were left out, as your Mac asks before anything looks in them; Add Project in Projects takes one from there.',
    'offer.not_repository': '{path} is not a git repository yet, as a project is; made one, its files stay as they are.',
    'add.no_directory': 'No folder is chosen.',
    'error.busy': "The checklist is being changed somewhere else. Trying again can work.",
    'checklist.all_done': 'That is everything, and Welcome stays in your decks, your guide with it.',
  };
  for (const [token, text] of Object.entries(said)) assert.equal(words[token], text, token);
  for (const token of ['demo.uncommitted', 'demo.unfinished']) assert.match(words[token] ?? '', /\{reason\} It is on the Projects page\.$/, token);
  assert.equal(words['guide.placeholder'], undefined);
  assert.doesNotMatch(readFileSync(new URL('../src/view/guide.ts', import.meta.url), 'utf8'), /placeholder/);
  assert.match(words['greeting'] ?? '', /Pick anything from the checklist, press Talk and say hello, or just type\.$/);
  assert.match(words['written.project'] ?? '', /Press Projects at the top to see it/);
});
