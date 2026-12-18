import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completeItem, nextItem, setItem, withItem } from '../src/host/checklist.ts';
import { itemIds } from '../src/items.ts';
import { emptyChecklist } from '../src/shared.ts';
import { installation } from './installation.ts';

test('what the person says of an item stays: the agent and what Frontier shows never check it again', () => {
  const unticked = withItem(emptyChecklist, 'usage', false, 'person', 1);
  assert.deepEqual(unticked.items.usage, { done: false, by: 'person', at: 1 });
  assert.equal(withItem(unticked, 'usage', true, 'agent', 2), unticked);
  assert.equal(withItem(unticked, 'usage', true, 'seen', 2), unticked);
  assert.equal(withItem(unticked, 'usage', true, 'person', 3).items.usage?.done, true);
});

test('checking off the item the person is on leaves none current, and the next is the first not done after it, round to the start', () => {
  const kept = withItem({ items: {}, current: 'devices' }, 'devices', true, 'agent', 1);
  assert.equal(kept.current, null);
  assert.equal(nextItem(kept, 'devices'), 'own-work');
  assert.equal(nextItem(kept, 'settings'), 'project');
  assert.equal(nextItem(itemIds.reduce((all, id) => withItem(all, id, true, 'agent', 1), emptyChecklist), 'usage'), null);
});

test('two surfaces checking items at once both count, and an item there is none of is refused with the ones there are', async () => {
  const self = installation();
  await Promise.all([setItem(self.context, { item: 'usage', done: true }), setItem(self.context, { item: 'settings', done: true, seen: true }), completeItem(self.context, { item: 'decks' })]);
  const kept = self.store.get('checklist') as { items: Record<string, { by: string }> };
  assert.deepEqual(Object.entries(kept.items).map(([id, { by }]) => `${id} ${by}`).sort(), ['decks agent', 'settings seen', 'usage person']);
  const refused = await completeItem(self.context, { item: 'holiday' });
  assert.ok('message' in refused);
  assert.match(String(refused.message), /project, chat, decks, install, devices, own-work, usage, settings/);
});

test('a project is seen once Frontier has one, and the person\'s own work once one is no demo; an item they said stays theirs', async () => {
  const { seenItems } = await import('../src/view/state.ts');
  let projects: { directory: string }[] = [];
  const context = {
    projects: { list: async () => ({ ok: true, value: projects }) },
    methods: { call: async () => ({ ok: false, unavailable: true, message: 'not installed' }) },
  } as unknown as Parameters<typeof seenItems>[0];
  assert.deepEqual(await seenItems(context, emptyChecklist), []);
  projects = [{ directory: '/home/me/frontier-demo-2' }];
  assert.deepEqual(await seenItems(context, emptyChecklist), ['project']);
  projects.push({ directory: '/home/me/code/site' });
  assert.deepEqual(await seenItems(context, emptyChecklist), ['project', 'own-work']);
  assert.deepEqual(await seenItems(context, withItem(emptyChecklist, 'project', false, 'person', 1)), ['own-work']);
});
