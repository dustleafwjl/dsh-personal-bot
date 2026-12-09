# dsh-personal-bot

A Super Agent coordinator for DeepSeek Harness (dsh): **Personal Bot**. Its primary
surface is one long-lived conversation; it oversees every workspace, project and
session, but does not do the heavy work itself — it turns a user goal into
subagent tasks, verifies the results, and remembers the project across sessions.

## What it adds

- **Personal Bot page** — the top entry above the Plugins icon, directly below New
  session. It is a New-Session-like surface: opening it **creates no session**; it
  reopens the one persistent Personal Bot conversation when it exists, otherwise
  it shows the hero + composer and waits for the first message. There is **no
  project picker**: the assistant is global and chooses the target project itself.
- **Assistant status drawer** — a right-side panel, not a standalone page. It opens
  beside the Personal Bot conversation (default open when entering from the
  sidebar) and shows only: a one-line global summary (running sessions, active
  spaces, waiting-on-you), a **Running now** list (project, task, duration,
  waiting-on), and a **Waiting for you** list with links back to the relevant
  session. It has no Workspaces, full-Session, Ledger or Settings tabs.
- **Cross-project tasks** — the Super Agent lists projects with
  `personal_bot_dsh_inventory`, then dispatches `subagent` with `cwd` = the target
  project path and `agent_preset` = standard / minimal / cordis / ptc. The runtime
  delivers the completion notice back into the Personal Bot conversation; the
  assistant verifies it before reporting.
- **Agent preset `Personal Bot`** — the persistent conversation runs this preset.
  The preset carries the coordination and Super Agent contract (first reply,
  workspace inventory, task description rules, independent verification,
  reporting, ledger, cron, red lines, context budget) plus the tools a coordinator
  needs (`subagent`, `send_message`, `ask_user_question`, `schedule_*`, filesystem,
  shell, web, `present`, compaction).
- **Context discipline** — the long conversation is compacted by the preset's
  compaction tool, and the persona reads memory on demand (`space_list`,
  `ledger_list`) instead of loading every brief and ledger entry each turn.
  Conclusions are written back to the briefs and ledger.
- **Durable memory tools** (registered only for this preset):

| Tool | Purpose |
|---|---|
| `personal_bot_dsh_inventory` | Super Agent inventory: every workspace, its project path, and its sessions with titles, cwd, live state and preset |
| `personal_bot_session_send` | Continue an **existing** Session: prompt its `sessionId` (queue by default, `steer` to interrupt). No new session is created; its turn end is delivered back to the coordinator as a **hidden internal message** (completed / failed / timeout still-running) |
| `personal_bot_ask_project` | Route a progress/status question to the most relevant existing Session under a project path/name; the coordinator relays the answer and does not scan project files. Returns candidates and supports `excludeSessionIds` for retry |
| `personal_bot_release_check` | Read-only release preflight: package name/version, CHANGELOG, npm registry, `npm whoami`, `npm view`, git clean/upstream/tags/remote. Returns next steps and a plan token; never logs in or publishes |
| `personal_bot_release_apply` | After explicit user approval, run build, git tag/push, `npm publish` and GitHub release, then verify `npm view`, remote tag and release. Requires the check's plan token and exact confirmation; refuses on missing login, mirror registry or dirty tree |
| `personal_bot_space_create` / `personal_bot_space_list` / `personal_bot_space_get` | Spaces (事项): one container per piece of delegated work, with goal and projects |
| `personal_bot_space_update` | Refresh the fixed seven-section brief (`最新进展 / 推进建议 / 约定 / 已定事项 / 进展 / 待定问题 / 下一步`) with revision-based conflict detection |
| `personal_bot_task_add` / `personal_bot_task_update` | Track each dispatched subagent task: description, agent name, user words and status |
| `personal_bot_ledger_add` / `personal_bot_ledger_list` / `personal_bot_ledger_update` / `personal_bot_ledger_close` | Cross-space ledger: corrections, constraints, open questions, pending brief decisions |
| `personal_bot_verify_record` / `personal_bot_verify_amend` / `personal_bot_verify_list` | Independent verification records: pass / pass with issues / rework / unverified, with evidence and deliverable roles |
| `/personal-bot` command | Overview of active spaces, open questions and ledger rules inside the conversation |

## Storage

All state is local, under `$DSH_HOME/personal-bot` (`~/.dsh/personal-bot` by default):

- `state.json` — spaces, tasks, ledger, verification records;
- `spaces/<spaceId>.md` — the human-readable seven-section brief, one file per space;
- `activation.json` — a small health marker written when the preset composition
  actually loads the plugin (version, time, process id);
- `client.json` — set when the Web page module loads in the browser;
- `client-action.json` — the last page action (start chat / open session), kept as a
  small diagnostic record.

The `.md` mirror is user-editable. If you edit it by hand, the next agent read
imports your edited sections, bumps the brief revision, and a later agent write
with a stale revision fails with a conflict instead of overwriting you. A file
that is not a recognizable brief is backed up once as
`spaces/<id>.md.user-edit-*.md` and then repaired from `state.json`.

Delegated workers run on a selectable shipped preset — `standard`, `minimal`,
`cordis` or `ptc` — never on `Personal Bot`: they must not inherit the coordinator
persona or its brief/ledger write tools.

Designed for one running dsh process per `$DSH_HOME`. Two hosts pointed at the
same home can overwrite each other's `state.json`; do not run them concurrently.

## Install

The bundle is installed per profile. From a dsh profile with the plugin manager
available, install the absolute directory of this package as a bundle. The
bundle patch inserts the package-root anchor row (which makes the Web client
module discoverable) and the `preset-personal-bot` declaration.

After installing or editing `client.js`, refresh the DSH window: the Web client
module is read from the bundle again and the new entry/status surfaces appear.
Host tool changes are composed into a Personal Bot session when the Host plugin
loads; the running DSH process needs **one restart** to load a newly added Host
tool. After that restart, new Personal Bot sessions see it immediately; an
already-open session keeps the composition it started with.

## Use

1. Click **个人助手 / Personal Bot** at the top of the left sidebar. You get the
   New-Session-like surface (no session is created). If a Personal Bot conversation
   already exists, it opens that conversation with its history instead.
2. Type what you want and send. The first message creates (or continues) the one
   persistent Personal Bot session; there is no project picker — the assistant is
   global and chooses the target project from its inventory. In the Personal Bot
   composer, typing `@` also offers **projects** (from the registered workspace
   list) alongside files/sessions; each pick becomes an atomic `@project` token
   that serializes to `@project <title> (<path>)` in the message, so the
   coordinator can route from explicit targets. Multiple projects are kept in
   pick order; a query with no match shows `没有匹配的项目`.
3. The **助手状态** drawer opens beside the Personal Bot conversation. Toggle it
   with the conversation-header action; entering from **个人助手** opens it by
   default. It contains only the global summary, **Running now** and **Waiting for
   you** (with session links). Other workspaces/sessions do not show the action.
4. For "how is project X doing", call `personal_bot_ask_project` with the project
   path or name and the question. It picks the most recently active/running
   session in that workspace and forwards the question; the coordinator only
   relays the answer (no project-file scanning). If the target says it does not
   know, returns nothing, or times out, retry with `excludeSessionIds` or tell the
   user no session can answer.
5. For a release, call `personal_bot_release_check` first. It reports package,
   version, registry, npm login state (`npm login`/token are user actions), git
   state and whether npm already has the version. After the user explicitly
   approves the exact package/version/registry, `personal_bot_release_apply`
   performs build/tag/push/publish/GitHub release and verifies the results.
6. To continue an **existing** session, call `personal_bot_session_send` with its
   `sessionId` and text. It prompts the same session (queue by default) instead of
   creating a new one. When that turn ends, the coordinator receives the result as
   an **internal message** with source kind `personal-bot/notification`: the model
   context sees the final answer, failure reason or timeout, while the Web chat
   hides the receipt and shows only the coordinator's reply.
7. Cross-project new work is dispatched with `subagent` (`cwd` = project path,
   `agent_preset` = standard / minimal / cordis / ptc); the runtime delivers the
   completion notice back into the Personal Bot conversation for verification.
8. The conversation runs the Personal Bot preset: context is compacted when it
   grows, and the agent reads memory on demand (`space_list`, `ledger_list`)
   instead of loading every brief and ledger entry each turn. Edit
   `~/.dsh/personal-bot/spaces/<spaceId>.md` to correct a brief by hand; the next
   agent write merges instead of overwriting it. Type `/personal-bot` for the text
   overview.

## Limitations

- The launcher is the New-Session-like surface; the actual chat runs in DSH's
  Conversation page so it keeps the full session UI and history. Opening the
  entry when a Personal Bot conversation exists goes straight to that conversation.
- The Personal Bot conversation is intentionally one persistent session. If it is
  archived or deleted, the entry resolves the most recent Personal Bot session or
  creates a fresh one on the next send.
- The Assistant status drawer is read-only. Archiving, deleting or renaming
  sessions/workspaces stays a user action in the sidebar; the Super Agent is told
  not to perform those.
- `personal_bot_session_send` delivers the target turn's end back to the
  coordinator as an internal message (`source.kind = personal-bot/notification`).
  The Web chat registers an exclusive conversation definition that suppresses
  that message, so the user sees only the coordinator's reply. The model still
  receives the message and is woken by it. A timeout is reported as `still
  running`, never as success; the final result follows if the target finishes
  while the waiter is still registered.
- The brief mirror is imported only on explicit agent reads/writes; external
  edits are not watched live.
- Data is stored per `$DSH_HOME`, not per profile; all profiles launched against
  the same home share the memory.
