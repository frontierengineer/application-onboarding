# Onboarding

The first deck a new Frontier installation shows: a guide to talk with, and a
checklist of eight things worth knowing. Pressing an item has the guide take you
through it. The guide opens pages, adds your first project and checks items off
as you go. You can type or talk, and hear its replies. Its presence, rings of
light around a bright core, moves with its voice.

It comes with every new installation, and is in the Registry for the ones that
were here before it. Close its deck, Welcome, whenever you like: it stays in
your decks.

## What the guide is

An agent on OpenCode, with one of the free models OpenCode offers, so there is
nothing to sign in to. It uses DeepSeek V4.1 Flash, or Hy4 Flash where that one
is not offered, and no other: OpenCode's page on its free models says their
providers keep none of what they are sent and train on none of it.

Nothing is sent before you write, talk or pick an item. The greeting is part of
the application. After that the model gets what you said, your checklist, the
names of your devices, projects, decks and applications, and the path of the
folder the agent runs in, which can hold your user name.

The agent is held to little, by OpenCode's own permissions and not by asking it:
no commands, no edits, no web, and only the Frontier tools named in
`src/agent.ts`. It is given none of your own instructions, skills or OpenCode
configuration. It can read files in the folder it runs in: its own, or the one
that chats with no project shared before Frontier gave each its own. Where the
OpenCode application is too old to hold it to this, the guide does not start and
says to update it.

## Without the guide

The checklist works without a model: each item is written out, with the reason
the guide did not answer and a way to ask again. Things Frontier itself shows,
such as a project you added or a chat you started, are checked off either way.
What you check or uncheck yourself stays as you left it.

## The presence

The presence is the first Frontier's: eight rings of waves around a bright
core, turning and changing color, drawn by its own WebGL 2 shader in
`src/view/presence.ts`, unchanged but for where it reads the voice from.

It read the voice from an analyser on the audio being played. Here Speech's
`follow-levels` tells how loud each reply is, in eight bands, ahead of its
sound, and `src/view/sound.ts` keeps that in time with what is heard. The four
measures the shader reads are made from them with weights fitted to what that
analyser gave for the same Kokoro speech, so it moves as it was tuned to.

It moves the whole time it is shown, as it did. Its rings shine a little more
and turn faster while the guide thinks, and its core is brighter while the
microphone is open and brighter again while you are heard. It shows that you
are heard, never how loud you are, which Frontier tells no application.
Nothing is drawn while its deck is not shown, and with reduced motion it is
one still picture. Where WebGL 2 is not there, as in a virtual machine with
no graphics, it is not shown.

## Projects

A project is added only when you press for it, and by Onboarding itself, never
by the guide, which has no tool that adds anything. Frontier does every git step:
it says what a folder is to git, makes a repository and commits. Nothing here
runs git.

"Make a demo repository" has Frontier make `frontier-demo` in the home folder of
a worker, a directory of its own and never one that is there, as a new project.
A small web page and a README are put in it, and Frontier commits them, as you,
with your own git identity and hooks. Where that commit fails, as on a machine
where git knows no name for you, it says so, and the project stays on the
Projects page to finish or remove.

"Look for my repositories" lists the git repositories in your home folder, four
folders deep. On a Mac it leaves out Documents, Desktop and Downloads, which
macOS asks about before anything looks in them. What it finds is shown to you,
and is sent to no one until you choose one. One that is a project already says
so, and is listed after the others. The one you choose is added as it is. A
folder that is no git repository is made one only once you press for that, and
for a folder inside a repository the repository's top is offered instead, named
as the project it is where it is one already.

## Layout

| Path | What |
| --- | --- |
| `contributions.json` | The application as data: its two panels, its deck and its methods. |
| `host.ts`, `src/host/guide.ts` | The conversation: the session, each turn, and what is said without one. |
| `src/host/checklist.ts` | What is checked off, and who said so. |
| `src/host/repositories.ts` | The demo repository, looking for yours, and adding the one you choose as a project. |
| `src/agent.ts` | The models it may use, the limits it is held to, and whether it can answer. |
| `src/instructions.ts`, `src/items.ts` | What the agent is told of itself, and of each item. |
| `surface.ts`, `src/view/` | The two panels, the voice and the presence. |
| `translations.json` | Every word a person reads, by token. |
| `test/` | Tests of the host's side, with a stand-in installation, of the voice and of the presence. No model is called. |

## Developing

```sh
npm test
```

It type-checks, tests and bundles against a Frontier checkout, which it finds at
`../../frontier` or at `FRONTIER_REPO`. To see it in Frontier, put this
repository in the `applications` directory beside the checkout, and from the
checkout run `bash modcon/scripts/tool.sh ui --remake --applications <that
directory>`.

## License

MIT, as `LICENSE` states.
