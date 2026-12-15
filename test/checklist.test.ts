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
  assert.equal(nextItem(kept, 'settings'), 'workspace');
  assert.equal(nextItem(itemIds.reduce((all, id) => withItem(all, id, true, 'agent', 1), emptyChecklist), 'usage'), null);
});

test('two surfaces checking items at once both count, and an item there is none of is refused with the ones there are', async () => {
  const self = installation();
  await Promise.all([setItem(self.context, { item: 'usage', done: true }), setItem(self.context, { item: 'settings', done: true, seen: true }), completeItem(self.context, { item: 'decks' })]);
  const kept = self.store.get('checklist') as { items: Record<string, { by: string }> };
  assert.deepEqual(Object.entries(kept.items).map(([id, { by }]) => `${id} ${by}`).sort(), ['decks agent', 'settings seen', 'usage person']);
  const refused = await completeItem(self.context, { item: 'holiday' });
  assert.ok('message' in refused);
  assert.match(String(refused.message), /workspace, chat, decks, install, devices, own-work, usage, settings/);
});
