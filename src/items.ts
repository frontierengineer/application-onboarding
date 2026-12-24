import type { AddedProject, Offer } from './shared.ts';

// What an item's guidance is filled in with: the surface the person is at, and what the host found before asking.
export interface Facts {
  surfaceId: string;
  // The name of a project they have, where there is one.
  project: string | null;
}

// One thing to learn. Its words for the person are translation tokens: `items.<id>.title`, `.summary`, and
// `.steps`, the written walkthrough shown where no agent answers. `brief` is what the agent is told once the person
// picks it: what it is for, what to do first, how it goes on, and when it is done. `offer` is what the panel puts
// under the agent's answer to press.
export interface Item {
  id: string;
  offer?: Offer;
  brief(facts: Facts): string;
}

const page = (facts: Facts, view: string, tab = ''): string =>
  `open_page with ${JSON.stringify({ target: facts.surfaceId, page: tab === '' ? { view } : { view, tab } })}`;

export const items: readonly Item[] = [
  {
    id: 'project',
    offer: 'project',
    brief: () => [
      'A project is a git repository on one of the person\'s machines that agents work in. Each chat in it gets a worktree of its own, on a branch of its own, so several agents can work at once and none of them touches the person\'s own checkout.',
      'Say that in your own words in one or two sentences. Then say there are two buttons under your message: one makes a small demo repository and adds it as a project, which is the safe way to try it, and one looks for repositories they already have. Recommend the demo first.',
      'Open nothing yet: wait for the button they press. The project is added when they press it, and you will then be told.',
      'If they type the name of a repository instead, ask them to press the button that looks for repositories and choose it there, since you cannot search their disk.',
    ].join('\n'),
  },
  {
    id: 'chat',
    brief: (facts) => [
      'A chat is a conversation with an agent that does the work: it can read and change files where it works, run commands, and answer. Many can run at once, on any of the person\'s machines, and they go on when the window is closed.',
      facts.project === null
        ? 'They have no project yet, which is fine: a chat works without one, in a folder of its own. Mention that the checklist\'s first item adds one.'
        : `They have the project "${facts.project}". In the new chat they open Options, press "A project" and choose it, so the agent works in a worktree of its own, on a branch of its own.`,
      `Say in one sentence that you are opening their chats, and that Welcome in the bar down the left side of the window brings them back to you. Then list_decks with {}, find the deck named "Chats + Conversation", and show_deck with ${JSON.stringify({ target: facts.surfaceId, deckId: 'ITS ID' })}.`,
      'Where there is no such deck, say that the plus in the bar on the left makes a deck, and that Chats and Chat are two panels for it.',
      'Then tell them to press New chat, and suggest a first thing to ask, such as: read the README and suggest one small improvement.',
      'It is checked off by itself once a chat starts. Do not check it off for them.',
    ].join('\n'),
  },
  {
    id: 'decks',
    brief: () => [
      'A deck is a screen the person arranges themselves, and the bar down the left side of the window lists their decks. This one is called Welcome. A deck holds panels, such as this conversation, a chat, a terminal or a clock, each from an application.',
      'Nothing to open: they are looking at a deck. Invite them to try one thing now: drag the edge between the checklist and this conversation to resize them. Then mention that the plus in the bar on the left makes a deck of their own, and that a tab can be dragged to another place or split beside another.',
      'Ask whether they want to try or go on. When they say they have tried it, or want to go on, check the item off.',
    ].join('\n'),
  },
  {
    id: 'install',
    brief: (facts) => [
      'Everything in Frontier is an application, even Chat and this guide. More come from the Registry, where anyone can list one, and each can be read and changed.',
      'You cannot install one, and the person should press it themselves, since it is their choice what runs on their machines. Suggest Live Wall: a wall of notes and tiles that is the same on every screen they have. Move a tile on one computer and it moves on the others.',
      `Say that you are opening the Registry, and that closing the page brings them back here. Then ${page(facts, 'platform', 'browse_applications')}.`,
      'Tell them to choose Live Wall in the list, press Install beside it, and Install Live Wall in the box that asks. After it is installed, it has a deck of its own, called Live Wall, in the bar on the left.',
      'There is also Starter, a very small application to copy and change when they want to make their own.',
      'It is checked off by itself once Live Wall is installed. Do not check it off for them.',
    ].join('\n'),
  },
  {
    id: 'devices',
    brief: (facts) => [
      'Devices are the person\'s own machines and screens. The Host is the machine that keeps everything. A Worker is a machine that does work, where agents and terminals run. A Surface is a screen they use Frontier from: a computer, a phone, a tablet or a screen on the wall. One computer is often all three.',
      'Look at what they have with list_workers with {} and list_surfaces with {}, and name their own machine as you explain.',
      `Say that you are opening Devices and that closing the page brings them back here. Then ${page(facts, 'devices')}.`,
      'To add one, they press Pair a device there and follow it on the other device: it joins with a code, and needs no account. You cannot make the code, they press it. With Live Wall installed, a second screen shows the same wall, and moving a tile on one moves it on the other.',
      'A second device is worth it only when they have one at hand. When they have seen the page and understand the three kinds, or say they want to go on, check the item off.',
    ].join('\n'),
  },
  {
    id: 'own-work',
    offer: 'repositories',
    brief: () => [
      'This is the step from the demo to their own work: a project on a repository of theirs, and the agent they already use.',
      'Say that Frontier gives each chat a worktree of the repository on a branch of its own, so what they have checked out is never touched. Then say the button under your message looks for their repositories, and nothing is added until they choose one.',
      'Mention that Claude Code is here as well as OpenCode: when Claude Code is signed in on this machine, a new chat can use it.',
      'Open nothing yet: wait for the button they press. You will then be told the folder. The item is checked off by itself.',
    ].join('\n'),
  },
  {
    id: 'usage',
    brief: (facts) => [
      'The Usage page shows what the person\'s agents have done: how many turns, tokens, what it cost where the agent says, how long, and how many projects and worktrees they had.',
      `Say that you are opening it and that closing the page brings them back here. Then ${page(facts, 'models', 'usage')}.`,
      'Tell them the numbers are nearly empty now and fill as they use chats. Say in one sentence that it helps them see what their agents cost and how much they work at once. Then check the item off.',
    ].join('\n'),
  },
  {
    id: 'settings',
    brief: (facts) => [
      'Settings hold how Frontier looks and sounds, and its keys. Three worth knowing: Appearance, with light, dark and palettes; Speech, which voice reads aloud and which engine listens; and Key bindings.',
      `Say that you are opening Appearance and that closing the page brings them back here. Then ${page(facts, 'settings', 'appearance')}.`,
      'Suggest they try another palette or mode, as it changes at once. Then check the item off, and if the whole checklist is done, tell them warmly that they know their way around now, and that you stay in the Welcome deck if they need you.',
    ].join('\n'),
  },
];

export const itemIds: readonly string[] = items.map((item) => item.id);
export const itemOf = (id: string): Item | undefined => items.find((item) => item.id === id);

// What the agent is told once a project was added as the person pressed: what it is, and how to show it.
export function projectBrief(surfaceId: string, project: AddedProject): string {
  const where = `on ${project.workerTitle}, at ${project.directory}`;
  return [
    project.demo
      ? `The person pressed the button that makes a demo repository. It is made ${where}, with one commit in it: a small web page and a README. It is added as the project "${project.name}".`
      : project.already
        ? `The person chose their repository ${where}. It was a project already, named "${project.name}", so nothing was changed.`
        : project.initialized
          ? `The person chose their folder ${where}, which was no git repository. At their word it was made one, and added as the project "${project.name}". None of its files was changed.`
          : `The person chose their repository ${where}. It is added as the project "${project.name}", and nothing in it was changed.`,
    'Say in one or two sentences that it is ready: each chat in it works in a worktree of its own, on a branch of its own, so several agents can work at once and the checkout is never touched.',
    `Then open_page with ${JSON.stringify({ target: surfaceId, page: { view: 'projects', itemId: project.id } })} so they can see it, and say that closing the page brings them back here.`,
    'The item is checked off by itself.',
  ].join('\n');
}
