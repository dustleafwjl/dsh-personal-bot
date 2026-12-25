# dsh-personal-bot

> 中文主文档: [README.md](README.md)

A DeepSeek Harness (dsh) bundle that adds **Personal Bot** — a coordinator agent
preset plus the Web surfaces around it. The intended workflow is one long-lived
conversation instead of a pile of session tabs: you state a goal, Personal Bot
files it as a *space*, delegates the actual work to subagents (possibly in other
projects), verifies what comes back, and writes the durable result to disk. A
right-side drawer shows what is running and what needs a decision.

The bundle contributes:

- the **Personal Bot** agent preset (id `personal-bot`) with its coordinator
  persona and tool set;
- a left-sidebar entry and a New-Session-like launcher page;
- a conversation-header action and the **Workbench** drawer;
- 28 `personal_bot_*` tools and the `/personal-bot` command;
- a hidden cross-session receipt channel, so a continued session's result
  returns to the coordinator without appearing in the chat.

All state is local. The package itself uploads nothing; only the release tools
run external commands (`npm view`, `git push`, `gh`, ...) against a project you
point them at.

## Contents

- [Requirements](#requirements)
- [Install and enable](#install-and-enable)
- [Interface](#interface)
  - [Left sidebar entry](#left-sidebar-entry)
  - [Launcher page](#launcher-page)
  - [Conversation header action](#conversation-header-action)
  - [Workbench drawer](#workbench-drawer)
  - [Settings (gear)](#settings-gear)
  - [What is not on these surfaces](#what-is-not-on-these-surfaces)
- [The `@` project source](#the--project-source)
- [Pending-question state machine](#pending-question-state-machine)
- [Coordinator tools](#coordinator-tools)
- [Cross-session receipts](#cross-session-receipts)
- [Storage and data](#storage-and-data)
- [Known limitations](#known-limitations)
- [Unverified in this repository](#unverified-in-this-repository)
- [Development](#development)
- [License](#license)

## Requirements

| | |
|---|---|
| dsh | `^0.4.0-alpha.1` (`engines.dsh`; currently installed version `0.4.0-alpha.1`) |
| Node.js | `^24.22.3 \|\| >=26.13.1` (`engines.node`, same range as DSH 0.4) |
| Client | Web; `dsh.client.platform` is `"web"` and the module is injected with `immediately: true` |
| OS | Windows uses the `pwsh` tool and `npm.cmd`; other platforms use `bash` and `npm` |

### Current compatibility range: DSH 0.4.0-alpha.1

`engines.dsh` declares `^0.4.0-alpha.1`, whose lower bound is the installed version tested in this upgrade; it no longer claims support for 0.2.x or 0.3.x. The actual breaking surfaces migrated for 0.4 are:

- Host workspace entities no longer carry `path`; the main directory now comes from `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)`. The Web `WorkspaceView.path` is still supplied by DSH.
- `tokenMeter.measure()` no longer carries the window; use `tokenMeter.contextPressure(session).contextWindow`. Recent session activity now comes from `readSurface().events[].time`.
- Browser associated service keys use `remote:agentPresets`; property access remains `ctx.remote.agentPresets`.
- `compaction-basic` explicitly sets `retainTail: true`: DSH 0.4 otherwise quotes recent dialogue in the checkpoint and ignores `retainRatio`.
- Cordis 4.2 requires plugin `apply` functions to return `void`; tool parameter schemas drop `minimum`/`maximum`, which are outside the DSH 0.4 JSON Schema subset (runtime validation still enforces the bounds).
- The `subagent` model tool no longer accepts `cwd`. Project work is sent to a visible session in the target workspace through `personal_bot_create_session`; the model-facing preset parameter remains `agent_preset` (the preset config key is `agentPreset`).

Node.js follows DSH 0.4 (tested locally on v26.14.0). The three optional `peerDependencies` (`dsh-agent`, `dsh-llm`, `dsh-session-projection`) are synchronized to `^0.4.0-alpha.1`; when `engines.dsh` is present, DSH uses it alone for plugin version compatibility. The client module is still scanned and injected by the Host, with no build step.

## Install and enable

1. Install this package directory as a bundle in the profile that should have
   Personal Bot. Two equivalent ways:
   - **Plugins → Add plugin** and choose the local directory, or
   - the `plugin_manager` tool with `action: install_bundle` and the absolute
     package directory as `target`.

   The package is published to the official npm registry; the current version
   is `dsh-personal-bot@0.2.0`, and a local-directory install also uses 0.2.0.

2. The bundle patch (`package.json` → `dsh.bundle.patch` → `cordis.patch.yml`)
   inserts two Loader rows:

   | Row id | Plugin | Purpose |
   |---|---|---|
   | `personal-bot-ui` | `dsh-personal-bot` (package root, `index.js`) | anchors `dsh.client` so the Web client scanner associates the module with a row, and mounts the Host snapshot/answer routes |
   | `preset-personal-bot` | `@deepseek-ai/dsh-agent-preset` | declares the **Personal Bot** preset |

   The package-root row is required: the Web client scanner only binds a
   package's `dsh.client` declaration to a Loader row whose specifier is the bare
   package name.

3. The preset declaration is `id: personal-bot`, `name: Personal Bot`,
   `order: 5`. It mounts:

   - persona (`@deepseek-ai/dsh-persona`) carrying the coordinator contract
     described below;
   - agent-instructions (`maxBytes: 65536`) and time-context;
   - shell: `tool-bash` (`disabled` on Windows) and `tool-pwsh` (`disabled`
     elsewhere);
   - `tool-fs` (`applyPatch: false`), `tool-fs-search`
     (`sampleOverCapGlobResults: false`), `tool-jobs`, `tool-schedule`,
     `tool-ask-user`, `tool-todo` (`allowParallelInProgress: true`),
     `tool-web` (`fetch: true`, `searchTimeoutMs: 60000`), `tool-present`;
   - a delegation group: `tool-subagent-control` (`interrupt: true`) and
     `tool-subagent` (`provider: spawn`, `toolName: subagent`,
     `modelSelection: true`, `modelDiscovery: true`, default `agentPreset:
     standard`, allowed presets `standard`, `minimal`, `cordis`, `ptc`);
   - a compaction group (`isolate: {compaction, toolResultPruner}`):
     `compaction-basic`, `command-compact`, and `tool-result-pruner` with
     `thresholdChars: 8192`, `headChars: 4096`, `tailChars: 1024`;
   - `personal-bot-memory`, which loads `dsh-personal-bot/tools`.

4. Start it: click **个人助手 / Personal Bot** in the left sidebar, or choose
   **Personal Bot** as the preset of a new session. The sidebar entry opens the
   launcher page; it does not create a session by itself.

### What takes effect when

| Change | Action needed |
|---|---|
| `client.js` (drawer, launcher, `@` source, in-app strings) | refresh the DSH window |
| Host code (`index.js`, `ui-host.js`, `tools.js`, `lib/`), preset composition, tool set | restart DSH |
| Replacing an installed package version | restart; a fresh JavaScript module generation is loaded |
| First installation | may activate through HMR; read the install result (`application`) rather than assuming |

After a restart, a **new** Personal Bot session composes the updated plugin set;
an already-open session keeps the plugin revision it started with, so verify
changed behavior in a new session.

Disabling or removing the bundle removes the preset, the sidebar entry, the
drawer and the tools. Files in the data directory are left alone.

## Interface

The Web half registers into these DSH slots:

| Slot | Registration |
|---|---|
| `main` | launcher page, key `personal-bot` |
| `sidebar.panellist` | entry id `personal-bot`, `order: -1` |
| `conversation.session.header.actions` | action id `personal-bot-status`, `order: 5` |
| `sidebar.right.pane.tab` | drawer body, key `dsh-personal-bot-status` |
| `sidebar.right.pane.tab.title` | drawer title |
| right-sidebar tab type | id `dsh-personal-bot-status`, kind `personal-bot-status` |

### Left sidebar entry

Registered in `sidebar.panellist` with id `personal-bot`, `order: -1`, locale
label **个人助手 / Personal Bot**, and the bot icon (also the package icon).
Selecting it mounts the launcher page above.

### New sessions inside the assistant space

DSH cannot bind a default agent preset to a workspace: a workspace's own
"new session" button creates a blank session with the deployment default. The
client therefore watches the session list — **a blank session created inside the
assistant space is switched to the Personal Bot preset before you send
anything** (`remote.agentPresets.select`; blank sessions only, a session that
already started a turn is left alone). Sessions created from the left
**个人助手 / Personal Bot** entry still land in the assistant space with the
Personal Bot preset; that behaviour is unchanged.

This is `client.js` logic: **refresh the page** to pick it up, no restart needed.
If a message was sent before the switch completed, that session keeps the
default preset — create one from the Personal Bot entry instead.

### Launcher page

A New-Session-like surface. It never creates a session merely by being opened.

- While the workspace/session inventories load it shows a spinner.
- If a Personal Bot session exists, it opens it and, 250 ms later, opens the
  Workbench drawer. The session it opens is the id saved in
  `localStorage['personal-bot.session']` when it still exists, otherwise the
  most recently updated Personal Bot session.
- If no Personal Bot session exists, it stays on the hero + composer.
- Composer: four-row textarea, Enter sends, Shift+Enter inserts a newline, the
  send button is disabled while empty or sending, and a failed send is reported
  in the hint line.
- The first send either creates a session in the workspace whose title matches
  `/默认|default/i` (falling back to the first workspace) with
  `agentPreset: "personal-bot"`, sends the text into it, opens it, and opens the
  drawer; or, when no workspace exists, starts a session in the current scope
  with the text as its prompt. No project picker is shown — the assistant picks
  the target project from its inventory.

### Conversation header action

Registered in `conversation.session.header.actions` (id `personal-bot-status`,
label **工作台 / Workbench**). It renders **only** for sessions whose agent preset is
`personal-bot` (read from the `agentPreset` projection, with a session-store
fallback); every other session shows nothing. Clicking it toggles the drawer: if
the right bar is expanded and already shows this drawer it hides it, otherwise
it opens the drawer tab.

### Workbench drawer

A right-sidebar tab, not a separate page: id `dsh-personal-bot-status`, kind
`personal-bot-status`, title **工作台 / Workbench**.

Content, top to bottom:

1. **Header and data state** — refresh (`↻`), settings (`⚙`), close (`×`).
   Host handshake failures, request timeouts, a missing/corrupt `state.json`,
   stale/unavailable context, migration-required and fresh installs all get a
   banner; state-file errors include the backup and `state-errors.log` paths.
   The context line's `stale` now means only "never sampled" or "no new sample
   for 10 minutes"; a `ledgerRevision` change shows "Ledger changed; the next
   turn will re-inject" instead of a false stale warning. A missing `percent`
   shows `—` + "No sample yet"; a real `0%` still shows `0%`.
2. **正在运行 / Running now** — running tasks and sessions. Task duration uses
   `updatedAt` as a fallback; sessions use the live `startedAt`. Clicking a
   task/session row opens it.
3. **待处理 / Needs you** — pending-decision sessions, `open` brief questions,
   unanswered messages and review tasks. More than eight rows fold with an
   expand control; questions show waiting time, and unanswered rows can be
   copied to the composer or ignored (ignore asks for confirmation).
4. **决定 / Decisions** — candidate and active decisions. Candidate count is
   shown separately next to the title; eight rows are shown first with an
   expand control. Candidates can be confirmed or ignored (both ask for
   confirmation); active decisions can be superseded. Expanding shows the full
   text, source and scope (space name or project path), not a literal `project`
   or a bare space id.
5. **待办 / Todos** — queued tasks and brief next steps; eight rows, expandable.
6. **Empty states** — each empty block gives a next step instead of only a
   sentence.

**The Decision history section was intentionally removed.** The v2
`/decisions` endpoint is a decision ledger (active/candidate/retired), not a
history of answered questions, and `test/client.test.js` asserts that the
history section is gone. The old README promised a section that no longer
exists; this is a documentation correction, not a missing feature. Answer
feedback now distinguishes the two outcomes: success says "answer recorded";
`delivered: false` says only "saved to the brief, but not delivered to the
session" and no longer shows success first. Pending transcript rows that match
a brief question are de-duplicated.

The pending-decision source is the `/state` snapshot. The Host route imports a hand-edited
`spaces/<id>.md` when that file is newer than `state.json`, then returns the
snapshot; there is no file watcher, but the 5-second poll picks it up. Filters are
deliberate: `space.status === 'active'`, `question.status === 'open'`, and the
question must be in the parsed brief.

Inline answer: `POST /answer` with `{spaceId, question, questionId?, fallbackSessionId?, answer}`.
It sets the question to `answered`, stores the original answer text, rewrites
the brief, then sends the answer to the coordinator as an internal
`personal-bot/notification`-kind followup. That message reaches model context but
is hidden by the same exclusive chat definition as cross-session receipts, so no
user bubble appears. The drawer only shows "answer recorded"; it no longer moves
the item into a history section. With no agent to receive the followup it returns
`delivered: false`; the drawer shows only the not-delivered message, never a
false success. Answer text is never executed as a command.

**Data safety:** a missing `state.json` first distinguishes a genuinely fresh
install from a file that used to exist. Only an empty directory may initialize;
a `.state-initialized` marker, `.backup/*`, `spaces/*.md`, `state.json.*`,
`context-log.jsonl` or `state-errors.log` makes the read fail with
`STATE_MISSING`, stops writes, and shows a Workbench banner. Corrupt JSON raises
`STATE_CORRUPT`, preserves the original and copies it to
`state.json.corrupt-<hash>`. Before every write the previous `state.json` is
copied to `.backup/auto-<timestamp>-<suffix>/state.json`; the newest ten are
kept, and a backup failure aborts the write with `STORE_BACKUP_FAILED`. To
recover, stop DSH, keep the whole data directory, copy the newest usable
`.backup/auto-*/state.json` back to `state.json`, and restart. Never replace
the original with an empty state.

Header actions: refresh (`↻`), settings (`⚙`), close (`×`). The snapshot is
re-read from the Host route every 5 seconds while the page is visible. Drawer
writes now include answering, accept/rework, decision confirm/ignore/supersede
and workspace settings; all require a ready Host, and migration-required
disables them with a banner. Archiving, deleting and renaming remain sidebar
actions.

Width: the drawer opens at `clamp(360px, 32vw, 560px)` — 32vw bounded to
360–560 px (461 px at 1440, 560 px at 1920). The responsive width is written on
every load; the old one-shot `setRightbar(300)` plus
`personal-bot.drawer-width-initialized` guard used to let later loads fall back
to DSH's 45vw default. It is written again before an open when the viewport
changed. A width the user dragged at the same size survives close/reopen; a
viewport change re-clamps on the next open. Below 900 px no pixel width is
written: the show action (launcher / auto-open) still asks the layout for the
existing fullscreen overlay, while the header toggle only opens the tab.

### Settings (gear)

The gear opens a **centered modal dialog** (backdrop; closes on Esc, backdrop click or close button; focus moves to the close button when it opens, Tab cycles inside the dialog, focus returns to the gear and the drawer keeps its scroll position); on narrow screens it becomes a full-screen sheet. Existing groups are preserved: Assistant and notifications, Channels, Assistant workspace, Data and diagnostics.

| Group | Contents | Status |
|---|---|---|
| 助手与通知 / Assistant and notifications | "回执在聊天中显示" / "Show receipts in chat" checkbox | works; stored in `localStorage['personal-bot.show-receipts']` |
| | "提醒时间偏好" / "Reminder time" select: off, daily 09:00, daily 18:00 | saved in `localStorage['personal-bot.reminder']`; this version does not schedule reminders and the UI says so |
| 接入渠道 / Channels | WeChat, Email, Other IM | all disabled with "尚未接入" / "Not connected"; a hint says channel connections are placeholders |
| 数据与诊断 / Data and diagnostics | data directory path and a copy button | read from the `/state` snapshot; copy failures are shown |
| 助手工作区 / Assistant workspace | "Use the dedicated workspace" or "Use an existing project directory"; project mode requires an explicit project pick | stored in `localStorage['personal-bot.workspace-mode']` / `['personal-bot.workspace-id']`; affects new sessions only, existing sessions are not moved. A failed save keeps the previous saved choice and reports the error; success shows a notice |

The dedicated workspace lives under the dsh data home as `personal-bot-workspace`; it is created and registered idempotently when the plugin loads or the Workbench is first opened, not only when a new session starts. It is titled **助手空间 / Assistant space** in the sidebar. DSH has no custom workspace icon or separate-group API, so the name and dedicated directory are the distinction; an unusable project path keeps the user's previously saved choice and reports the error in Settings instead of silently switching to the dedicated workspace.

Showing receipts turns the hidden channel off: while the checkbox is on, the
exclusive chat definition no longer claims `personal-bot/notification` messages,
so they stop being hidden; the shipped input definition then renders them as
visible context entries (user-role messages with a non-`user` source kind), not as
normal user chat bubbles. With it off (the default) they are hidden from the chat
and only reach the model context.

The settings/preferences live in browser `localStorage`; they are not written to
the data directory and are not shared between browsers.

### What is not on these surfaces

- No session/workspace archiving, deletion or renaming: those stay manual sidebar
  actions. The one drawer write is answering an open question. The persona is told
  not to archive/delete/rename either.
- No channel connections, no cron editor, no full memory page (see
  [Development](#development) for the unused page component).
- The launcher markup includes a status rail and a "查看工作台" button, but the
  stylesheet hides both (`.pb-launch-rail{display:none!important}` and
  `.pb-launch-top{display:none}`), so on the launcher page the drawer is reached
  by opening an existing Personal Bot conversation (automatic) or through the
  conversation header action.

## The `@` project source

`client.js` registers an extra input-trigger source:

```js
{ trigger: '@', name: 'personal-bot-project', order: -1, showGroupTitle: false }
```

- **Scope** — it participates only in sessions whose preset projection is
  `personal-bot`; any other session receives `[]` from `candidates()`.
- **Candidates** — the host workspace list. The query is trimmed and lowercased;
  a workspace matches when its title or full path contains the query; an empty
  query lists every workspace. Each row is labelled with the workspace title
  (falling back to the last path segment), described by that last path segment,
  uses a folder icon, and is grouped under 项目 / Projects.
- **No match** — exactly one non-insertable row labelled "没有匹配的项目" / "No
  matching project" (value is empty; picking it produces no token).
- **Token** — picking emits one atomic insert:
  `{ source: 'personal-bot-project', ref, label, appearance: 'folder',
  clipboardText: '@<title>' }`, where `ref` is the JSON
  `{kind: 'project', path, title}`. The codec serializes the token into the
  message as `@project <title> (<path>)`; copying the chip gives `@<title>`.
- **Multiple projects** — every pick inserts an independent token; several can
  coexist in one message in insertion order. There is no multi-select inside a
  single pick.
- **Relationship to file/session completion** — this is an *additional* `@`
  source. The plugin does not register, replace or reorder DSH's own file and
  session sources; DSH merges the registered sources in the composer popup. How
  the groups are ordered there is host behavior and is not asserted by this
  package.

Unit tests cover the candidate list, the Personal Bot-only scope, the no-match
row, the pick payload and the serialization.

## Pending-question state machine

A question that needs an answer is **not** just a sentence in the conversation.
It is a durable row in the active space's brief, and the drawer is a view of that
row:

```text
personal_bot_ask_user
        │  one atomic tool: record + surface
        ▼
      open ── answer (drawer POST /answer) ──▶ answered (+ answer, answeredAt)
        │
        ├── personal_bot_question_update ──▶ shelved (+ reason)
        ├── personal_bot_question_update ──▶ expired  (+ reason)
        └── asked again (≤ 3 times) ──▶ open, askedCount + 1, lastAskedAt
```

The row shape is `{id, question, status, askedCount, lastAskedAt, sessionId?,
answer?, answeredAt?, reason?}`. `id` is stable per question; the brief mirror
renders `askedCount`, `lastAskedAt` and `id`, so the user can see whether the
agent is asking the same thing repeatedly.

Constraints:

- **One source of truth** — only the brief. The drawer filters active spaces and
  `status === 'open'`; it does not maintain its own question list. `/state`
  imports recognized hand edits before returning, so manually added open
  questions also appear.
- **Atomic ask** — `personal_bot_ask_user` writes the open row and surfaces it in
  the drawer in one call. A failed write fails the call; the coordinator must not
  keep asking in chat without a row.
- **Bounded follow-up** — the same open question can be asked at most three
  times; the fourth call is rejected. Answer, shelve or expire it.
- **Closure gate** — a task cannot be set to `completed`, `canceled` or
  `closed_verified` while its space has an open question. The tool rejects the
  update until the question is answered/shelved/expired or the user explicitly
  keeps waiting.
- **Soft self-check** — `personal_bot_question_audit` scans a draft for
  question-shaped sentences (`要不要/是否/建议你/...`) and warns when no open row
  matches. It is a warning, not a hard block, to avoid killing normal prose.
- **Inline answer** — `POST /answer` is the same write-back path: status becomes
  `answered`, the original answer is stored, the brief is rewritten, and the
  answer is sent to the coordinator as an internal hidden followup (not a visible
  chat message). The drawer shows "answer recorded"; the removed history section is
  no longer promised. A `delivered: false` response only shows the not-delivered message.

`ask_user_question` remains useful for transient UI prompts that do not need
durable tracking, but it is not a substitute for this mechanism.

## Coordinator tools

The preset row `personal-bot-memory` loads `dsh-personal-bot/tools`; `apply()`
registers the tools on that Agent's tool registry and returns a bounded
Markdown `text` result, which is what the model receives. They are not available
to other presets. Argument errors are raised as `参数 <field> ...` and are meant
to be readable by the model.

| Tool | Key parameters (`*` = required) | Result |
|---|---|---|
| `personal_bot_space_create` | `name*`, `goal*`, `projects[]`, `conventions[]` | creates a space with the seven-section brief; returns id and revision |
| `personal_bot_space_list` | `includeArchived`, `limit` (1–50, default 20) | active spaces with one-line progress and task counts |
| `personal_bot_space_get` | `spaceId*`, `taskLimit` (1–200, default 20), `sections[]`, `sinceRevision`, `verificationLimit` (1–20, default 6) | requested sections only; `unchanged:true` when the revision matches |
| `personal_bot_space_update` | `spaceId*`, `revision*`, `name`, `goal`, `projects[]`, `progress`, `suggestions[]`, `conventions[]`, `decisions[]`, `log[]`, `openQuestions[]`, `nextSteps[]`, `appendLog`, `status` | writes the brief; decisions/conventions sync to the ledger and return `synced`; conflict payload keeps the latest brief |
| `personal_bot_task_add` | `spaceId*`, `title*`, `description*`, `doneWhen[]`, `agentName`, `sessionId`, `userWords`, `status` | records a dispatched task under a space |
| `personal_bot_task_update` | `taskId*`, `status`, `agentName`, `sessionId`, `title`, `description`, `doneWhen[]`, `report`, `note` | updates a task; the task is looked up across all spaces; refuses `completed`/`canceled`/`closed_verified` while the space has an open question |
| `personal_bot_ask_user` | `spaceId*`, `question*`, `sessionId` | atomically records an `open` question with id/askedCount/lastAskedAt and surfaces it in the drawer; same open question increments at most 3 times |
| `personal_bot_question_update` | `spaceId*`, `questionId*`, `status*` (`open`/`answered`/`shelved`/`expired`), `answer`, `reason` | lifecycle updates; `answered` requires the answer, `shelved`/`expired` require a reason |
| `personal_bot_question_audit` | `text*`, `spaceId` | soft HITL self-check for question-shaped sentences with no matching open question; warns, never blocks normal prose |
| `personal_bot_ledger_add` | `kind*`, `text*`, `sourceQuote*`, `sourceConversation*`, `replaces`, `supersedes[]`, `scope`, `evidenceRef` (required for `correction`/`constraint`), `expiresAt` (constraints only), `note`, `askedCount` | appends a ledger entry; duplicates return the existing id; 120 active cap |
| `personal_bot_ledger_list` | `kind`, `status`, `scope`, `sinceRevision`, `includeCandidates`, `includeClosed`, `includeExpired`, `limit` (1–100, default 40) | entries grouped by kind; `unchanged:true` when the revision matches |
| `personal_bot_ledger_update` | `entryId*`, `text`, `replaces`, `scope`, `rationale`, `evidenceRef`, `note`, `askedCount`, `expiresAt`, `status` (`active`/`shelved`) | v2: changing `text` creates a new entry and supersedes the old one; other fields may change in place |
| `personal_bot_decision_add` | `text*` (1–200), `scope*`, `rationale`, `alternatives[]`, `sourceConversation`, `sourceQuote`, `sourceMessageId`, `evidenceRef`, `supersedes[]`, `origin` | writes one authoritative decision; scope is `all` / `space:<id>` / `project:<absolute path>`; duplicate active returns the existing id |
| `personal_bot_decision_supersede` | `entryId*`, `text*`, `reason*`, source fields | adds a new decision and marks the old one `superseded`/`supersededBy`; never rewrites text in place |
| `personal_bot_decision_confirm` | `entryId*`, `text?`, `sourceQuote?`, `sourceMessageId?` | promotes a miner candidate to active |
| `personal_bot_recall` | `query`, `mode` (`state`/`history`), `scope`, `kind`, `status`, `since`, `limit` (1–10, default 5) | sourced results; `RECALL_HISTORY_UNAVAILABLE` when history is unavailable |
| `personal_bot_context_status` | none | pressure, pack size/hash, injection and compaction counts; `CONTEXT_METER_UNAVAILABLE` without meter/usage |
| `personal_bot_state_check` | none | duplicate/orphan/view/candidate reconcile; reports, never deletes |
| `personal_bot_ledger_close` | `entryId*`, `reason*`, `answer` | sets `status: done`, `closeReason`, `closedAt`; an answer is appended to `note` |
| `personal_bot_verify_record` | `spaceId*`, `verdict*`, `taskId`, `sessionId`, `evidence[]`, `outstandingIssues[]`, `deliverables[]` | records an independent verification |
| `personal_bot_verify_amend` | `verificationId*`, `verdict`, `evidence[]`, `outstandingIssues[]`, `deliverables[]` | amends an existing record instead of deleting it |
| `personal_bot_verify_list` | `spaceId*`, `since`, `verdict`, `limit` (1–20, default 8) | recent verification records plus `refs` |
| `personal_bot_create_session` | `project*`, `task*`, `agentPreset` (standard/minimal/cordis/ptc), `timeoutMinutes` | creates a **visible** session in that workspace, sends the first task, and returns its `sessionId`; reads back the session cwd and refuses to send the task if it differs from the requested path |
| `personal_bot_session_send` | `sessionId*`, `text*`, `mode` (`queue`/`steer`, default `queue`), `timeoutMinutes` (1–240, default 15) | prompts an existing session; registers the receipt waiter |
| `personal_bot_ask_project` | `project*`, `question*`, `excludeSessionIds[]`, `timeoutMinutes` | routes a status question to the most relevant existing session in a project |
| `personal_bot_release_check` | `project*` | read-only npm/git release preflight with a plan token |
| `personal_bot_release_apply` | `planToken*`, `confirmation*`, `confirmed*` | runs the approved publish sequence and verifies it |
| `personal_bot_dsh_inventory` | `includeEmpty` (default true) | workspaces, their sessions (title, id, live marker, preset) |

### Spaces and the seven-section brief

A space is the container for one piece of delegated work: goal, optional
projects, a fixed brief, tasks and verification records.

| Section (zh) | Field | Content |
|---|---|---|
| 最新进展 | `progress` | one-line progress (the update tool caps it at 30 characters) |
| 推进建议 | `suggestions` | suggestions, at most 2 (each ≤120 characters by tool validation) |
| 约定 | `conventions` | long-lived rules |
| 已定事项 | `decisions` | decisions that affect the whole space |
| 进展 | `log` | `{date, summary, reportPath?}` entries |
| 待定问题 | `openQuestions` | `{question, status: open/answered/shelved, askedCount, answer?}` |
| 下一步 | `nextSteps` | steps not dispatched yet |

- `space_create` starts at revision 1 with progress "刚建立，尚未派发任务。".
- `space_update` requires the current `revision`. List fields are full
  replacements; `appendLog` appends one entry. A stale revision does not write:
  the tool returns `conflict: true` plus the latest brief, and the model is told
  to merge and retry with the new revision. Importing a hand-edited mirror also
  bumps the revision, so a stale write loses to the user's edit.
- `space_list` only lists `active` spaces unless `includeArchived` is set; the
  mirror is synchronized for every listed space.
- `space_get` returns the brief plus the last `taskLimit` tasks (newest first)
  and the last 6 verification records.

### Tasks

`personal_bot_task_add` stores title, self-contained description, `doneWhen`,
optional `agentName` (the subagent's activation name, used by `send_message`),
optional `sessionId`, `userWords`, and a status. Statuses:
`queued`, `running`, `awaiting_user`, `completed`, `canceled`,
`closed_takeover`, `closed_verified` (default `queued`).
`personal_bot_task_update` can change any of these and attach `report`/`note`;
it searches all spaces for the task id and errors when it is missing.

### Ledger

The ledger holds long-lived memory that spans spaces. Kinds:
`correction`, `constraint`, `open_question`, `context_gap`. Invariants enforced
in code:

- `correction` must carry `replaces` (the old practice it overturns), both on add
  and after an update — dropping it is rejected, so a broken rule cannot be
  persisted;
- `expiresAt` is accepted only for `constraint`;
- `askedCount` defaults to 0 for `open_question`;
- statuses are `active`, `superseded`, `done`, `shelved`; update accepts only
  `active`/`shelved`, and `ledger_close` sets `done`.

`ledger_list` hides closed entries older than 7 days even with
`includeClosed`, and hides expired constraints unless `includeExpired` is set.

### Verification records

`verdict` is one of `pass`, `pass_with_issues`, `rework`, `unverified`. Evidence
is mandatory for every verdict except `unverified`; `rework` also requires at
least one `outstandingIssue`. `deliverables` are `{path, role}` with role
`deliverable` or `evidence`. Recording a verdict also moves the linked task:
`pass`/`pass_with_issues` → `closed_verified`, `rework` → `running` (except for
tasks already canceled or taken over). Records are capped at the last 100 per
space, and `verify_amend` changes a record in place while keeping its id.

### Project routing: inventory, continue, ask

- `personal_bot_dsh_inventory` lists every workspace with its sessions: title
  (or the session cwd when no title exists), id, an 在线/online marker for live
  sessions, and the preset. Up to 30 sessions per workspace; extra sessions are
  summarized as a count; sessions not owned by a workspace appear under
  "未分组会话". It requires `workspaceRegistry` and performs no mutation.
- `personal_bot_session_send` prompts an **existing** session (never creates
  one). It needs `sessionController`; `mode: queue` appends to the current turn,
  `mode: steer` interrupts it. A receipt waiter is registered before the prompt;
  if the Host has no notification listener the tool says so in its result.
- `personal_bot_ask_project` resolves the project by normalized exact path or
  title, otherwise by path suffix/contains or title contains. On DSH 0.4 the
  path comes from `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)`;
  the older `workspace.path` is only a fallback without the environment API.
  Candidates come
  from that workspace's sessions and skip: the calling session, ids in
  `excludeSessionIds`, and sessions whose header origin is `subagent`. If any
  candidate does not run the `personal-bot` preset, only those are considered.
  Each candidate gets a deterministic **relevance score** from its title, the
  last 12 surface events, and the workspace path; matched keywords are reported.
  Relevance sorts first; running state and recent activity only break ties,
  with activity derived from `readSurface().events[].time`. The tool then asks
  up to three candidates. It evaluates the answer (empty, refusal, too short, or
  no distinctive keyword from the question) and on a bad answer re-ranks the
  remaining sessions using the question plus the failed answer's terms, instead
  of mechanically taking the next list row. The final result includes the
  selected session, its matched keywords/running/updated reasons, the answer, and
  the attempt log; total failure lists every asked session with its answer.
  With no notification listener it falls back to one non-blocking dispatch and
  says so. With no candidate session it says nobody can answer. The coordinator
  is not supposed to scan project files instead.

### Subagent dispatch and continuation

`subagent` itself comes from the preset's `tool-subagent` row, not from this
package. DSH 0.4 removed `cwd` from the model tool: a child starts in the
caller's session directory. Work that depends on a target project therefore
uses `personal_bot_create_session` to reach a visible session in that
workspace; `subagent` is reserved for independent analysis that does not need
the target directory. The model-facing option is still `agent_preset` (the
patch's config key `agentPreset` selects the default `standard`), allowing
`standard`, `minimal`, `cordis`, and `ptc` — never `personal-bot`, so workers do
not inherit the coordinator persona or its memory tools. Continuations for an
existing worker use `send_message`'s `agent` argument with its returned name
(stored as `agentName` in task records); stopping uses `interrupt_agent`.
`personal_bot_task_add` / `personal_bot_task_update` record what was
dispatched and what came back.

### Context discipline

The persona tells the agent to read summaries (`space_list`, `ledger_list`)
instead of loading every brief, and the preset mounts compaction plus
tool-result pruning (results over 8192 characters are pruned to 4096 head + 1024
tail characters).

### Context management (state v2)

Long sessions no longer rely on the compaction summary to remember decisions.
`state.json` moves to `version: 2`; `ledger` is the single authoritative store
for `decision` / `correction` / `constraint`, and a space's `已定事项` /
`约定` sections are ledger views. The `personal-bot-context` preset plugin
builds a bounded `<state-pack>` (target 4,000, hard cap 6,000 characters) and
appends it as a hidden `user` message in `agent/pre-step`: on the first run,
on a new turn whose pack hash changed, and unconditionally after every
`compaction/end`; later steps in the same turn never duplicate it. A message
whose source kind is `personal-bot/state-pack` is not a human question.

Budgets: one tool result is cut at 8,000 characters; one turn's tool output is
capped at 20,000 (the next call returns `budgetExceeded` before reading).
`compaction-basic` uses `thresholdRatio: 0.58`, `retainTail: true`,
`retainRatio: 0.08`, `maxTokens: 8192`. DSH 0.4 otherwise quotes recent
dialogue instead of keeping an original tail; `retainTail: true` preserves the
old behavior. `personal_bot_decision_add` / `decision_supersede` /
`decision_confirm` write facts; `personal_bot_recall` retrieves cold facts with
sources (`HISTORY_UNAVAILABLE` when history search is unavailable);
`personal_bot_context_status` and `personal_bot_state_check` expose the meter
and reconcile report. Host `apiVersion` is 3 with `/context` and `/decisions`
CRUD; `/state` only gains fields.

Migration and rollback:

```bash
node scripts/migrate-context.mjs --dry-run
node scripts/migrate-context.mjs --apply
node scripts/rollback-context.mjs --yes
node scripts/context-selftest.mjs            # 8 end-to-end checks
node scripts/context-demo.mjs                # decision -> 3 compactions -> next pack
```

A v1 state makes context management read-only (`MIGRATION_REQUIRED`) until the
script runs. Setting the `personal-bot-context` config `enabled: false` disables
injection without touching data. `context-log.jsonl` records numeric events only
and rotates at 1 MB.

### `/personal-bot` command

Registered on the Host command service (inside the preset scope) when available.
It prints an overview: active spaces with progress and open-question counts, up
to four open questions, up to six active ledger entries with kind labels, the
corruption-recovery notice if any, and the path of the brief directory.

### Release check and release apply

`personal_bot_release_check` is read-only. For a project path or workspace name
it resolves the package directory (project root `package.json`, else the first
`package.json` under `containers/` or `packages/`) and reads name/version, then
runs `npm config get registry`, `npm whoami`, `npm view <name> version`,
`npm view <name>@<version> version`, `git status --porcelain`,
`git rev-list --count` ahead/behind, `git tag --list`, `git remote get-url
origin`, and looks for `CHANGELOG.md`. It reports a plan, the next steps, a
single-use `planToken` that expires after 20 minutes, and the exact confirmation
line

```text
PUBLISH <name>@<version> -> <registry>
```

`canApply` is true only when npm is logged in, this version is not published,
the git tree is clean, and the registry is `https://registry.npmjs.org`.

`personal_bot_release_apply` requires that `planToken`, the exact confirmation
string, and `confirmed: true`. It revalidates the package name/version, npm
login, that the registry is still the same official registry, a clean tree, and
that tag `v<version>` does not exist; the token is consumed before any
irreversible step. It then runs, where applicable: `npm run build` (only if
`package.json` has a build script), `git tag v<version>`, `git push origin HEAD`,
`git push origin v<version>`, `npm publish --access public`, and
`gh release create v<version>`. Afterwards it verifies with `npm view`,
`git ls-remote --tags`, and `gh release view`; a failed `gh` step is reported but
does not undo the publish. npm/git failures are translated into an action
(hidden login/OTP/403/version conflict/404/network/mirror).

Actions that stay with the user, never the tool: `npm login`, OTP/2FA
verification, storing an access token, approving the irreversible publish, and
installing/authenticating `gh`. The tool never reads, prints or stores a token,
and refuses a non-official registry.

## Cross-session receipts

`lib/notifications.js` installs one global `session/event` listener (from the
root Host row `personal-bot-ui`) and keeps an in-memory waiter per target
session. When a turn of that target ends — and only for turns after the prompt
was sent — the waiter is settled and a message is injected into the originating
session through `agent.followup(...)` with:

```js
{
  role: 'user',
  source: { kind: 'personal-bot/notification', form: 'notice', summary: '跨会话回执' }
}
```

`client.js` registers an **exclusive** chat definition for `user/message` events
with that source kind and returns no view node, so the receipt does not appear in
the conversation. The event still reaches the model context, and it wakes the
coordinator to reply. With "Show receipts in chat" enabled, the definition stops
matching and the receipt is no longer hidden: the shipped input definition
renders it as a visible context entry (a user-role message with a non-`user`
source kind), not as a normal user chat bubble.

Three outcomes:

| Outcome | Message |
|---|---|
| Completed | "目标会话已完成" + reason label + the last non-empty assistant message text of that turn (its text parts joined, up to 6000 characters, or "（目标会话没有返回文本结论）") |
| Failed | "目标会话结束，但未成功" + reason label: `失败：<message>`, `被中断`, `被阻塞`, `达到输出上限`, `被中断（恢复时补记）`, or `结束（<kind>）` |
| Timeout | "目标会话仍在运行" — about N minutes waited, and explicitly **not** success. The waiter stays registered, so if the target finishes later while still waiting, a final completed/failed receipt follows |

If the originating agent no longer exists, the receipt is dropped silently — the
package never falls back to a visible user bubble. Waiters live in Host process
memory, so a restart loses pending receipts. A model-visible receipt requires
both `sessionController` (to prompt) and the root listener (to deliver); without
them, `session_send` says no automatic result will arrive.

## Storage and data

Everything is local, under one directory per DSH home:

| Path | Content |
|---|---|
| `state.json` | version, timestamps, `spaces` (brief, tasks, verifications), `ledger` |
| `spaces/<spaceId>.md` | the human-readable seven-section brief, one file per space |
| `activation.json` | health marker written by the tools half after registrations succeed: `version`, `activatedAt`, `pid` |
| `client.json` | written by the Web module when it loads in a browser (`loadedAt`) |
| `client-action.json` | last posted page action (the route exists; the current client posts only `client-loaded`, see below) |
| `state.json.corrupt-<timestamp>` | backup of an unparsable state file |
| `spaces/<id>.md.user-edit-<timestamp>.md` | backup of an unrecognizable brief file |

Path resolution: the tools half uses `config.dataDir` from its preset row when
set, otherwise `$DSH_HOME/personal-bot`, otherwise `~/.dsh/personal-bot`. The
Web host half always resolves `$DSH_HOME`/home and does not read that config, so
leave `dataDir` unset unless you also change the page. Data is per home, not per
profile.

### The brief mirror

Each space write renders Markdown in exactly this shape:

```markdown
# <space name>

目标：<goal>

## 最新进展
- <progress>

## 推进建议
- ...

## 约定
- ...

## 已定事项
- ...

## 进展
- 2026-12-09 <summary>（报告：<reportPath>）

## 待定问题
- <question>（answered）（答：<answer>）（问过 N 次）

## 下一步
- ...
```

Empty sections keep their heading with no bullets. Unknown `##` headings are
ignored by the parser; a file with none of the seven headings is not a brief.

### Hand edits and merge behavior

- Import happens only when an agent tool reads or writes through
  `syncSpaceEdits` — i.e. `space_list`, `space_get`, `space_update`,
  `verify_list`, and the `/personal-bot` overview. There is no file watcher.
- If the file content hash differs from the stored `briefHash`, the parser's
  fields replace those stored sections, the revision is incremented, `updatedAt`
  and `userEditedAt` are set, and the canonical mirror is rewritten.
- A CRLF-only change is normalized to LF before hashing, so line endings alone
  are not treated as an edit.
- An unrecognizable file is backed up once per distinct content
  (`spaces/<id>.md.user-edit-<timestamp>.md`), then repaired from `state.json`;
  the rejected hash is remembered so repeated reads do not create more backups.
- Because the import bumps the revision, an agent write carrying the earlier
  revision fails with a conflict payload containing the latest brief instead of
  overwriting the user's edit. User edits win until the agent merges and retries.

### Concurrency and durability

- All writes go through `MemoryStore.mutate`, which serializes read-modify-write
  cycles per store instance with a promise chain; a failing operation does not
  commit.
- `state.json` is replaced atomically: write to
  `state.json.<pid>.tmp`, then rename (with a remove-and-rename fallback on
  Windows).
- The state is parsed once and cached in memory; another process editing
  `state.json` while this Host runs is not picked up by the tools. The Web host
  half re-reads the file on every request, so the page reflects tool writes.
- An unparsable `state.json` is renamed to `state.json.corrupt-<timestamp>` and
  the store restarts empty with a `recovered` marker (surfaced by
  `/personal-bot`).
- Run one DSH process per data directory. Two Hosts pointed at the same home can
  overwrite each other's `state.json`.

### Host HTTP routes

The `personal-bot-ui` row registers a prefix route `/plugins/dsh-personal-bot`:

| Route | Method | Behavior |
|---|---|---|
| `/state` | GET/HEAD | snapshot: `ok`, `generatedAt`, `dataDir`, `missing`, `recovered`, `spaces` (active first, then by `updatedAt` desc), `ledger` (by `updatedAt` desc); if a brief mirror is newer than `state.json`, recognized edits are imported first; mirror bookkeeping (`briefHash`, `rejectedEditHash`, `rejectedEditBackup`) is stripped |
| `/version` | GET/HEAD | `{ok, apiVersion, capabilities: ['state','answer','brief-sync']}`; the client probes this on drawer load and shows a restart banner + disables inline reply when the Host is older |
| `/answer` | POST | `{spaceId, question (or questionId), answer, fallbackSessionId?}`; writes `answered` + answer to the brief, sends the answer to the coordinator as an internal hidden followup, and reports `delivered`/`deliveryError`; body capped at 64 KiB |
| `/client-loaded` | POST | writes `client.json` |
| `/client-status` | GET/HEAD | `{ok, known, clientPath, marker}` diagnostics for the Web module |
| `/client-action` | POST | writes `client-action.json` (body capped at 16 KiB) |

Requests from another origin are rejected with 403 (a missing `Origin` is
accepted for local tooling); non-GET/HEAD on `/state` is 405; `/answer` is POST
only; unknown paths are 404. All responses are `Cache-Control: no-store`.

An older Host has no `/answer` route: its generic GET-only handler answers
`POST /answer` with 405 and the internal text `GET only`. The client treats
404/405 (or `GET only`) as a version mismatch and shows **界面与后台版本不一致，请重启应用后再试**
instead of exposing that internal string. While `/version` is missing or
mismatched, the reply control is disabled and the drawer lists the other
Host-dependent capabilities (inline replies, release execution, visible-session
creation, project questions) as needing a restart.

## Known limitations

- The launcher page's status rail and top status button are hidden by CSS, so a
  brand-new user reaches the drawer through the conversation header action; the
  drawer opens automatically only when an existing Personal Bot conversation is
  opened from the entry.
- Drawer width: `clamp(360px, 32vw, 560px)`; the solved column is 461 px at
  1440 and 560 px at 1920. Below 900 px the drawer uses the fullscreen overlay
  and no pixel width is written. Dragging at the same viewport survives
  close/reopen; a viewport change is re-clamped on the next open.
- The reminder-time preference is stored but never consumed; nothing schedules
  reminders from this package.
- Channel rows are placeholders and cannot be connected.
- Settings and the remembered Personal Bot session id live in `localStorage`,
  so they are per browser profile.
- Receipts are Host-process memory: pending receipts do not survive a restart,
  and a receipt whose originating session is gone is dropped.
- The `@` project source is a single-pick source; multi-select is not provided.
- `personal_bot_ask_project` and `personal_bot_session_send` only *route*; they
  do not summarize or verify the target's answer themselves.
- The release tools execute `npm`/`git`/`gh` synchronously in the Host process
  (`execFileSync`), blocking it while they run (build/publish timeout 300 s,
  push 180 s, and 30 s for the `npm view`/`npm whoami` checks).
- Only the official npm registry is accepted for publishing; other registries
  are refused rather than translated.
- Package discovery is limited to the project root or the first package under
  `containers/` and `packages/`; other monorepo layouts are not found.
- Tasks are unbounded in `state.json`; verification records are capped at 100
  per space. The (currently unused) memory page renders only bounded slices:
  last 30 tasks, 8 verifications, 60 ledger rows.
- The launcher is a read-only view. The only drawer write is answering an open
  question; archiving/deleting/renaming memory or sessions is not exposed.
- `client-action.json` is no longer written by the shipped client: the
  `recordAction` helper exists but nothing calls it, so only `client-loaded`
  arrives from the page.

## Unverified in this repository

These are implemented in code and covered by unit tests with stubs, but were not
exercised against a live DSH session while this README was written:

- a real end-to-end receipt (model sees it, chat hides it) for completed, failed
  and timed-out turns;
- `personal_bot_ask_project` and `personal_bot_session_send` against actual
  running sessions, including `steer` mode;
- `personal_bot_create_session` against a live workspace (a visible sidebar
  session with the first task delivered);
- the drawer's inline answer (`POST /answer`) against a live open question,
  including brief write-back and actual session delivery;
- `personal_bot_ask_user` / `personal_bot_question_update` / the task-closure
  gate against a running agent, including the max-3 follow-up and soft audit;
- `/state` importing a real hand-edited `spaces/<id>.md` on a running Host;
- the `@` project popup inside the real composer (placement relative to file and
  session candidates, chip editing, deletion);
- the drawer on viewports narrower than 900 px (overlay path) and any visual
  layout below 980/760 px;
- whether toggling "Show receipts in chat" makes already-received receipts
  visible without a reload (the match function reads the stored preference at
  event time, but message rendering timing is a host concern);
- `personal_bot_release_apply` against a real registry, a real tag push and a
  real `gh release`; only the confirmation string and failure mapping are
  tested;
- the exact restart requirement per change: this package's own progress notes
  record one restart being needed for newly added Host tools, while the install
  result's `application` state is the authoritative signal. Verify in a new
  session.

## Development

| File | Role |
|---|---|
| `index.js` | package-root anchor; re-exports `apply`, `inject`, `name` from `ui-host.js` |
| `ui-host.js` | Host row: prefix route, snapshot + answer endpoint, installs the notification listener |
| `client.js` | browser module: dictionaries, CSS, launcher, drawer, header action, `@` source, hidden receipt definition, slot registrations |
| `tools.js` | preset tool half: 28 tools, `/personal-bot` command, activation beacon |
| `lib/store.js` | state shape, brief Markdown format/parse, serialized writes, summaries |
| `lib/notifications.js` | cross-session waiters and internal receipts |
| `lib/release.js` | confirmation line, confirmation validation, failure translation |
| `cordis.patch.yml` | bundle patch: anchor row + preset declaration |
| `locale/{zh,en}.json` | Plugin Manager title/description/detail metadata |
| `docs/DETAIL.md`, `docs/DETAIL.zh.md`, `docs/preview.svg` | detail page image for the plugin manager |
| `lib/workspace-compat.js` | DSH 0.4 default-environment directory resolution with legacy view fallback |
| `lib/context-*.js`, `lib/decisions.js`, `lib/reconcile.js` | state pack, budget, decision ledger, background candidates and reconciliation |
| `test/*.test.js` | unit tests |

The in-app strings are **not** read from `locale/*.json`: the runtime
dictionaries live in `client.js` (`const zh = {...}` / `const en = {...}`).
`locale/*.json` is only the plugin-manager metadata.

`client.js` is a plain browser script registered through
`window.__ModuleLoader__`; the Host halves are ESM. There is no build step.

### Commands

```sh
npm test        # node --test "test/*.test.js"
npm run check   # syntax checks for entry and main modules
```

`npm test` currently runs 119 tests in 22 files, all passing. Coverage includes
storage and revision conflicts, data safety, context packs and budgets,
decisions/candidates/reconciliation, migration and rollback, background miner,
cross-session receipts, question gates, client and drawer, Host routes, routing,
and the DSH 0.4 workspace-environment, TokenMeasurement, activity and tool-schema-subset contracts.
Per-file case counts are intentionally no longer duplicated here:

| File | Covers |
|---|---|
| `test/workspace-compat.test.js` | DSH 0.4 main-directory resolution, legacy fallback, inventory/routing/visible-session creation, activity sorting without `updatedAt` |
| `test/context-service.test.js` | tool-output budget, context metering, `contextPressure` window, stale and pendingInjection |
| `test/ui-host.test.js` | snapshot/data-safety routes, answers and decisions, context summary, DSH 0.4 assistant workspace reuse |
| `test/client.test.js` | client factory and slots, hidden definitions, `@` project source, preset switching and source constraints |
| `test/store.test.js`, `test/context-tools.test.js`, `test/decisions.test.js` | space/task/verification/ledger tools, decision ledger and context tools |
| `test/context-pack.test.js`, `test/context-inject.test.js`, `test/miner.test.js`, `test/reconcile.test.js` | state packs, pre-step injection, candidate extraction and reconciliation |
| `test/state-safety.test.js`, `test/migration.test.js`, `test/notifications.test.js`, `test/routing.test.js`, etc. | state protection, migration/rollback, cross-session receipts and routing |

If your environment prevents the test runner from spawning child processes
(`spawn EPERM`, common under a restrictive sandbox), run each file in-process
instead, e.g. `node test/store.test.js`.

### Code debt

- `client.js` still contains a full memory page (`MemoryPage`, with the
  Workspaces/Sessions/Spaces/Ledger/Settings tabs) and its helpers
  (`WorkspaceGrid`, `SessionGroups`, `CommandBox`, `SuperChats`). The current
  module does not register it, so it never renders; the drawer replaced it.
- `STATUS_TAB_IDS`/`statusTabIds` describe that unused page.
- The `verifications` label key is missing from both runtime dictionaries, so
  that component would print the raw key if the page were mounted again.
- `recordAction` is unused (see limitations).

## License

MIT. See [LICENSE](LICENSE).
