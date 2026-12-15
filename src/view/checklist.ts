import type { PanelContext } from '../../../application';
import { nextItem } from '../host/checklist.ts';
import { items } from '../items.ts';
import { type Checklist, applicationId } from '../shared.ts';
import { text } from '../text.ts';
import { h, info, set } from './dom.ts';
import { ask, watchChecklist, watchSeen } from './state.ts';
import { checklistCss } from './styles.ts';

export function mountChecklist(context: PanelContext): void {
  const t = (token: string, values: Record<string, string | number> = {}): string => text(context, token, values);
  let kept: Checklist | null = null;
  const problem = h('p', { class: 'problem', role: 'alert', hidden: true });

  const start = async (item: string, row: HTMLElement): Promise<void> => {
    set(row, { 'aria-busy': 'true' });
    const refused = await ask(context, { item });
    set(row, { 'aria-busy': null });
    problem.textContent = refused ?? '';
    problem.hidden = refused === null;
  };
  const check = async (item: string, done: boolean): Promise<void> => {
    const answered = await context.methods.call(applicationId, 'set-item', { item, done });
    problem.textContent = answered.ok ? '' : answered.message;
    problem.hidden = answered.ok;
    if (!answered.ok) show();
  };

  const rows = items.map(({ id }, index) => {
    const title = t(`items.${id}.title`);
    const box = h('input', { type: 'checkbox', 'aria-label': t('checklist.check', { title }), ...info(title, t('checklist.check_info')) });
    const badge = h('span', { class: 'here' }, t('checklist.here'));
    const button = h('button', { type: 'button', class: 'item', ...info(title, t('checklist.pick_info')) },
      h('span', { class: 'title' }, title), h('span', { class: 'summary' }, t(`items.${id}.summary`)), badge);
    const row = h('li', { style: `--order: ${index}` }, box, button);
    box.addEventListener('change', () => void check(id, box.checked));
    button.addEventListener('click', () => void start(id, row));
    return { id, row, box, button };
  });

  const count = h('p', { class: 'count', 'aria-live': 'polite' });
  const bar = h('progress', { max: String(items.length), value: '0', 'aria-label': t('checklist.progress') });
  const all = h('p', { class: 'all', hidden: true }, t('checklist.all_done'));

  function show(): void {
    if (kept === null) return;
    const { items: states, current } = kept;
    const done = items.filter(({ id }) => states[id]?.done === true).length;
    const next = nextItem(kept, null);
    for (const { id, row, box } of rows) {
      const checked = states[id]?.done === true;
      box.checked = checked;
      set(row, { 'data-done': checked ? '' : null, 'data-current': current === id && !checked ? '' : null, 'data-next': current === null && next === id ? '' : null });
    }
    count.textContent = t('checklist.count', { done, all: items.length });
    set(bar, { value: String(done) });
    all.hidden = done < items.length;
  }

  document.head.append(h('style', {}, checklistCss));
  document.body.append(h('main', { class: 'checklist' },
    h('header', {}, h('h1', {}, t('checklist.title')), h('p', { class: 'lead' }, t('checklist.lead')), bar, count),
    problem,
    h('ol', {}, rows.map(({ row }) => row)),
    all));

  const list = watchChecklist(context, (read) => { kept = read; show(); seen.again(); });
  const seen = watchSeen(context, () => kept);
  context.lifecycle.onUnmount(() => { list.stop(); seen.stop(); });
}

