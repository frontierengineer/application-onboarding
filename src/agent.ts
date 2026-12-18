import type { FieldValues, Runtime, Worker } from '../../application';
import { openCodeId } from './shared.ts';

// OpenCode's free models whose provider keeps nothing it is sent and trains on none of it, as OpenCode's own page on
// them says, the one to use first. Where neither is offered there is no agent: another is never used in its place,
// since the person is told which model hears them.
export const models: readonly { id: string; label: string }[] = [
  { id: 'opencode/deepseek-v4.1-flash-free', label: 'DeepSeek V4.1 Flash' },
  { id: 'opencode/hy4-flash-free', label: 'Hy4 Flash' },
];

// The only Frontier tools the guide has. None runs a command, installs, adds a project, or looks through a disk: a
// project is added by Onboarding itself, as the person presses for it.
export const frontierTools: readonly string[] = [
  'call_method', 'open_page', 'close_page', 'show_deck',
  'list_workers', 'list_surfaces', 'list_projects', 'list_decks', 'list_runtimes', 'list_applications', 'list_speech_engines',
];

export const runtimeOptions: FieldValues = { frontierTools: frontierTools.join(', '), confined: true, withoutPersonalSetup: true };

// Whether the guide can answer now, and where; or why it cannot, in the Runtime's own words where it has some.
export type Agent =
  | { kind: 'ready'; workerId: string; modelId: string; model: string }
  // It will be ready with nothing done: OpenCode is installing itself or listing its models.
  | { kind: 'waiting'; reason: string }
  | { kind: 'missing'; what: 'worker' | 'opencode' | 'outdated' | 'model' };

export function judgeAgent(workers: readonly Worker[], runtime: Runtime | null): Agent {
  if (runtime === null || runtime.id !== openCodeId) return { kind: 'missing', what: 'opencode' };
  const offered = new Set(runtime.options.map((option) => option.key));
  if (Object.keys(runtimeOptions).some((key) => !offered.has(key))) return { kind: 'missing', what: 'outdated' };
  const connected = workers.filter((worker) => worker.isConnected());
  if (connected.length === 0) return { kind: 'missing', what: 'worker' };
  const reports = connected.flatMap((worker) => {
    const report = runtime.on(worker.id);
    return report === null ? [] : [{ workerId: worker.id, report, ids: new Set(report.models.flatMap((model) => model.versions.map((version) => version.id))) }];
  });
  for (const model of models) {
    const found = reports.find(({ report, ids }) => report.ready && ids.has(model.id));
    if (found !== undefined) return { kind: 'ready', workerId: found.workerId, modelId: model.id, model: model.label };
  }
  if (reports.some(({ report, ids }) => report.ready && ids.size > 0)) return { kind: 'missing', what: 'model' };
  return { kind: 'waiting', reason: reports.find(({ report }) => !report.ready)?.report.reason ?? '' };
}
