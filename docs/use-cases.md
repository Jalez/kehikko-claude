# What the Claude module is for

> **Draft for the person to review.** An agent wrote this list from the README and the code; nothing in it has been
> decided yet. Reword, merge, split or strike a line. Every use case gets an end-to-end Gherkin scenario in
> `behaviour/`, tagged `@UC-CLAUDE-…`; until a use case has one it is in `behaviour/uncovered.json`, which only shrinks.

The use cases, in the person's words, and the ones an agent has. An id is for good: reword a line freely, never reuse or
rename its id. "Covered" means a scenario walks the use case, not that every word of the line is tested.

## A space's conversation

- **UC-CLAUDE-1** Opening a space opens its one conversation; its other conversations are said and can be deleted, and runs leave by themselves.
- **UC-CLAUDE-2** A space with no conversation yet starts a new one in the project's folder, and it becomes that space's own once I say something in it.
- **UC-CLAUDE-3** I connect a conversation I started elsewhere with `/kehikot-here`, make it the space's own, or disconnect it.
- **UC-CLAUDE-4** A conversation Claude Code carries on under a new id, or one I `/resume` or `/clear`, stays the space's conversation.
- **UC-CLAUDE-5** A conversation already running somewhere else is asked about before a copy is opened, and the answer is remembered.

## The terminal

- **UC-CLAUDE-6** I use Claude Code's own terminal in the container: type, answer its questions, and see what it is doing.
- **UC-CLAUDE-7** My conversation keeps running when I reload the page, leave the space or restart Kehikot, and I come back to the same screen.
- **UC-CLAUDE-8** A small container shows what the conversation is doing at a glance: working, needs me, finished.
- **UC-CLAUDE-9** If Claude Code is not installed I am told, and one press installs it; a copy too old is updated.

## What the conversation is doing

- **UC-CLAUDE-10** I see how full the context is, the model and the cost, and I compact or clear the conversation with a press.
- **UC-CLAUDE-11** I see how much of my subscription allowance is used, in the footer and in the sessions' own status line.
- **UC-CLAUDE-12** I am told in the Inbox when a conversation needs me, asks a decision, was refused an action, or finished, and opening the item lands on the question.
- **UC-CLAUDE-13** A conversation or background task cut off by a restart is resumed or said once, never silently lost.
- **UC-CLAUDE-14** An idle conversation I am not looking at is put away after a while and comes back when I open its space.

## Settings

- **UC-CLAUDE-15** I choose the model for new sessions, the permission mode for runs that spaces start, and the other folders sessions may work in.
- **UC-CLAUDE-16** I turn resuming after a restart, the status line, waking on messages and acting on messages on or off, and no agent can press them.

## Agents

- **UC-CLAUDE-17** A conversation is told its place and the modules on its kehikko from its first turn, and again when they change.
- **UC-CLAUDE-18** Another agent session's message is typed into mine when it is safe to, and waits when I am busy or mid-answer.
- **UC-CLAUDE-19** An agent lists the places and conversations of a project, with their state and context, through the module's door.
- **UC-CLAUDE-20** An agent says how its turn ended (done, research complete, needs a decision) and the person is told accordingly.
- **UC-CLAUDE-21** A space started for a step or a task opens its conversation with the brief, adds each turn to the step's record, and I can stop it.
- **UC-CLAUDE-22** I place a module on the kehikko and the shell commands it guards (a test run, a build) are run through it or refused with its reason, in the conversation and its subagents; the skills of the modules there, and the ones I wrote for the kehikko, are in that conversation's `/` menu and nowhere else.

## Writing a test

- A new test is a scenario in `behaviour/` that names the use cases it covers as `@UC-CLAUDE-…` tags.
- One happy path through the use case, plus at most one failure: the one that matters to the person.
- Nothing about layout: steps say what the person or the agent can tell.
