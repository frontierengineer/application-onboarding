import type { HostRegistration } from '../application';
import { completeItem, readChecklistMethod, setItem } from './src/host/checklist.ts';
import { forPerson, openConversation, send, startAgain, stopGuide } from './src/host/guide.ts';
import { addProject, findRepositories, makeDemo } from './src/host/repositories.ts';

export const registration = {
  methods: {
    'read-checklist': { call: (context) => readChecklistMethod(context) },
    'complete-item': { call: (context, input: Record<string, unknown>) => completeItem(context, input) },
    'open-conversation': { call: (context) => openConversation(context) },
    send: { call: (context, input: Record<string, unknown>) => send(context, input) },
    stop: { call: (context) => stopGuide(context) },
    'start-again': { call: (context, input: Record<string, unknown>) => startAgain(context, input) },
    'set-item': { call: forPerson(setItem) },
    'find-repositories': { call: forPerson((context) => findRepositories(context)) },
    'make-demo': { call: forPerson(async (context, input) => ({ ...(await makeDemo(context, input)) })) },
    'add-project': { call: forPerson(async (context, input) => ({ ...(await addProject(context, input)) })) },
  },
} satisfies HostRegistration;
