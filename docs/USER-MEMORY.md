# User memory

What the agents know about the person, in every repo and folder: **notes** (preferences, writing style, background)
and a **glossary** (words the user means something specific by). It sits next to the per-folder memory
(`apps/engine/src/memory.ts`, `memory_*` tools) and does not replace it: facts about a repo go there, facts about the
person go here.

Code: `apps/engine/src/user-memory.ts`. UI: Settings > You (`apps/desktop/src/lib/components/UserMemory.svelte`).
Tests: `apps/engine/test/user-memory.test.ts`, `user-memory.integration.test.ts`.

## Storage

One file for every scope: `<dataDir>/user-memory.json` (`{ notes, glossary }`). It is not under `memory/`, so no scope id
can collide with it. It is read and written whole and synchronously.

## What a session is shown

`userMemoryInstruction` adds a `<user_memory>` block to every session's system prompt, ahead of the folder's own memory:
the glossary (A to Z), then the notes. The repo's own instruction files and the conversation outrank it. When it does
not fit `maxInjectedChars`, the least recently updated entries are left out and the block says how many; the list tools
still show everything. With agent writes off and nothing saved, nothing is added.

## Agent tools

`user_memory_save`, `user_memory_update`, `user_memory_list`, `glossary_set`, `glossary_list`. There is **no delete tool**:
only the user deletes. The tools are on the Copilot MCP endpoint too (`COPILOT_MCP_TOOLS`).

- Nothing is evicted. A full list refuses the write (409) and the answer tells the agent to rewrite an entry instead.
- At most 12 writes per turn (the same cap as the folder memory); none while `agentWrites` is off.
- Glossary: one entry per term. Setting a term, or one of its aliases, rewrites the entry. An alias that belongs to
  another entry is refused.
- A session that read untrusted content (`taint.ts`) must ask before it writes, because the entry reaches every future
  session. The list tools' results are marked untrusted like `memory_list`.
- The secret filter of the folder memory applies (`looksSecret`).

## Limits

Global, in `settings.userMemory`, clamped on use (`USER_MEMORY_RANGES`); a missing or invalid value is the default.

| Limit | Default | Range |
|---|---|---|
| `maxNotes` | 30 | 1 to 200 |
| `maxNoteText` | 300 | 40 to 1000 |
| `maxGlossary` | 100 | 1 to 500 |
| `maxMeaningText` | 200 | 40 to 600 |
| `maxInjectedChars` | 3000 | 500 to 12000 |

Lowering a limit below what is saved keeps everything and only refuses new entries. `agentWrites: false` makes the
memory read-only for agents. A `null` limit (sent by "Reset to defaults") means the default.

## HTTP

`GET /api/user-memory` returns the state (entries, limits, defaults, ranges, write switch, injected size).
`POST|PUT|DELETE /api/user-memory/notes[/:id]`, `POST|PUT|DELETE /api/user-memory/glossary[/:term]`,
`DELETE /api/user-memory` (clear all). Limits and the switch go through `POST /api/settings` (`userMemory`). The event
`user_memory.changed` tells an open Settings page to reload.

## Not built yet

- A glossary (and a note kind) per folder, with the folder's term overriding the global one.
- Showing only the entries a message names, once the injected size limit is routinely hit.
- A badge on the You tab for entries agents wrote since the user last looked (today: a "new" chip for three days).
