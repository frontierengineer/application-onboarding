import type { Failure, MethodCallContext, Result, Unavailable } from '../../../application';
import { itemIds, items } from '../items.ts';
import { type Checklist, type ItemState, checklistKey, emptyChecklist, readChecklist } from '../shared.ts';
import { failure, text } from '../text.ts';

type Answer<T> = T | Failure | Unavailable;

export async function loadChecklist(context: MethodCallContext): Promise<Checklist> {
  const read = await context.store.getJson<unknown>(checklistKey);
  return read.ok ? readChecklist(read.value) : emptyChecklist;
}

// Reads the checklist, changes it and writes it only if nothing else did meanwhile, trying again where it did.
export async function changeChecklist(context: MethodCallContext, change: (kept: Checklist) => Checklist): Promise<Result<Checklist>> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const entry = await context.store.getJsonEntry<unknown>(checklistKey);
    if (!entry.ok) return entry;
    const kept = readChecklist(entry.value?.value);
    const next = change(kept);
    if (next === kept) return { ok: true, value: kept };
    const written = await context.store.putJsonEntry({ key: checklistKey, value: next, revision: entry.value?.revision ?? null });
    if (written.ok) return { ok: true, value: next };
    if (written.unavailable || !written.retriable) return written;
  }
  return failure(text(context, 'error.busy'), true);
}

// What the person said of an item stays; what the agent says or Frontier shows only ever checks it off, and never
// against a person who unchecked it.
export function withItem(kept: Checklist, item: string, done: boolean, by: ItemState['by'], now: number): Checklist {
  const before = kept.items[item];
  if (by !== 'person' && (!done || before?.by === 'person' || before?.done === true)) return kept;
  if (before !== undefined && before.done === done && before.by === by) return kept;
  return { current: done && kept.current === item ? null : kept.current, items: { ...kept.items, [item]: { done, by, at: now } } };
}

export function nextItem(kept: Checklist, after: string | null): string | null {
  const from = after === null ? 0 : itemIds.indexOf(after) + 1;
  const order = [...itemIds.slice(from), ...itemIds.slice(0, from)];
  return order.find((item) => kept.items[item]?.done !== true) ?? null;
}

const titleOf = (context: MethodCallContext, item: string): string => text(context, `items.${item}.title`);

export async function readChecklistMethod(context: MethodCallContext): Promise<Answer<Record<string, unknown>>> {
  const kept = await loadChecklist(context);
  return { items: items.map(({ id }) => ({ item: id, title: titleOf(context, id), done: kept.items[id]?.done === true })), current: kept.current };
}

export async function completeItem(context: MethodCallContext, input: Record<string, unknown>): Promise<Answer<Record<string, unknown>>> {
  const item = input.item;
  if (typeof item !== 'string' || !itemIds.includes(item)) return failure(text(context, 'error.no_such_item', { items: itemIds.join(', ') }), false, 'item');
  const changed = await changeChecklist(context, (kept) => withItem(kept, item, true, 'agent', Date.now()));
  if (!changed.ok) return changed;
  const next = nextItem(changed.value, item);
  return { item, done: changed.value.items[item]?.done === true, next: next === null ? null : titleOf(context, next) };
}

export async function setItem(context: MethodCallContext, input: Record<string, unknown>): Promise<Answer<Record<string, unknown>>> {
  const { item, done } = input;
  if (typeof item !== 'string' || !itemIds.includes(item)) return failure(text(context, 'error.no_such_item', { items: itemIds.join(', ') }), false, 'item');
  const changed = await changeChecklist(context, (kept) => withItem(kept, item, done === true, input.seen === true ? 'seen' : 'person', Date.now()));
  if (!changed.ok) return changed;
  return { item, done: changed.value.items[item]?.done === true };
}
