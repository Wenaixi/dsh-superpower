# DSH Tools Reference for Superpowers

> Model-facing DSH tool reference, verified against the official DSH source checkout at
> https://github.com/deepseek-ai/deepseek-harness, tag **`dsh-v0.4.0-alpha.1`**:
> **DSH 0.4.0-alpha.1, cordis 4.2.2-alpha.4, schemastery 3.20.2-alpha.4, client React ^19.3.1**.
> The tag's generated `docs/tool-catalog.md` is the authoritative name list; the package paths
> below are each owning package's `repository.directory`.
> Tool *availability* depends on assembly (bundle layers + preset + profile patch); this page lists
> the tool names the platform packages register, the owning package, and the assembly condition
> that decides whether a session sees them.
> Before trusting any row here against a different DSH version, re-verify it: follow the
> dsh-plugin-dev skill's source-verification-and-caches.md (layer 1 first: installed package
> sources, hit-and-stop), and read the owning package's `lib/*.js` for the exact schema and behavior.

## Core Mapping

The left column is the generic action name Superpowers skills use; the right column is the DSH tool that implements it.

| Skill action | DSH equivalent | Notes |
|---|---|---|
| `Bash` / `bash` | `pwsh` (Windows) / `bash` (else) | `pwsh` is the shell tool on Windows; `bash` registers only in non-Windows assemblies (each is disabled by a `process.platform` guard in the other). Long-running commands use `run_in_background: true` (when the `ctx.jobs` service is assembled) and are collected with `job_output` / `job_list`; a foreground call that outlives `timeoutMs` is promoted to a background job instead of being killed (`promoteOnTimeout`, default true). |
| `Read` / `Write` / `Edit` | `read` / `write` / `edit` (plus `read_image`, `apply_patch`) | The `@deepseek-ai/dsh-fs-observation-policy` gate exists but the shipped compositions leave its row disabled, so mutations are unconditional by default. When a deployment enables it: `read` needs no prior check, `write`/`edit` require the target to have been observed first, an unobserved overwrite fails with `FS_NOT_OBSERVED`, and a file changed since it was read fails with `FS_STALE_VERSION`. |
| `Glob` / `Grep` / `Grep -R` | `glob` / `grep` | `glob` finds paths by pattern, `grep` searches content with ripgrep syntax. Both are unconditional foreground tools backed by the packaged ripgrep binary; capped results spill to a saved file through the optional spill store. |
| `Task` / `Subagent` | `subagent` / `subagent_fork` | Two instances of the same plugin (`dsh-tool-subagent`): `subagent` rides the `spawn` provider, `subagent_fork` rides `fork` (inherits this conversation's completed history). `list_subagent_models` registers only when model discovery is enabled. `workflow` registers only when a `workflowEngine` service is assembled. |
| `AskUserQuestion` | `ask_user_question` | Blocking by default; a `mode: timed` assembly adds `timeout` (a positive timeout in seconds; `timeout: -1` keeps the call blocking indefinitely) and a pending/answer duality. Obey the `userQuestions` channel always. |
| `TodoWrite` | `todo_write` | Whole-list replacement, logged per call. Content must be non-empty and unique; `allowParallelInProgress` is a required assembly choice (the shipped presets set `true`, allowing several `in_progress` items). |
| `Skill` | `skill` | `skill(name)` resolves through `ctx.skills.list/get` — the same catalog the `/skill` user command and the session skill catalog read. A user slash invocation injects the identical `<skill_content>`. |
| `WebSearch` / `WebFetch` | `web_search` / `web_fetch` | Two independent tools — there is no combined `web` tool. Both execute through the `ctx.web` seam; the search backend is pluggable. |
| `/skill <name>` | `skill` tool or the user's explicit `/skill` command | Both paths render the same `<skill_content>`; a user invocation also marks the skill's catalog entry as user-invocable. |
| `git worktree` | `enter_worktree` / `exit_worktree`, or `git worktree` in `pwsh` | The model-facing worktree tools come from `@deepseek-ai/dsh-experimental-tool-worktree`, assembled by the forge-bundle ("Change requests & worktrees") on Web and Desktop (or the standalone worktree bundle). `enter_worktree` enters a named worktree, creating a branch and checkout when none has that name; `exit_worktree` returns to the source checkout. Listing, merging, and removing checkouts stay plain `git worktree` commands in the shell. |

## Complete Tool Catalog

The model-visible names contributed by the shipped tool packages at `dsh-v0.4.0-alpha.1`, with the owning package and its repository path. Conditional entries name the assembly condition.

```text
run_code                       @deepseek-ai/dsh-tool-registry-ptc (packages/core/tool-registry-ptc; PTC presentation root)
pwsh / bash                    @deepseek-ai/dsh-tool-pwsh | dsh-tool-bash (packages/shell/tool-pwsh | tool-bash)
bash / pwsh (persistent)        @deepseek-ai/dsh-tool-bash-persistent | dsh-tool-pwsh-persistent (packages/shell/tool-bash-persistent | tool-pwsh-persistent)
load_workspace_dependencies    @deepseek-ai/dsh-tool-workspace-dependencies (packages/skill/tool-workspace-dependencies)
read / write / edit / read_image / apply_patch   @deepseek-ai/dsh-tool-fs (packages/fs/tool-fs; apply_patch follows edit)
glob / grep                    @deepseek-ai/dsh-tool-fs-search (packages/fs/tool-fs-search)
str_replace_editor             @deepseek-ai/dsh-tool-str-replace-editor (packages/fs/tool-str-replace-editor)
skill                          @deepseek-ai/dsh-tool-skill (packages/skill/tool-skill)
subagent / subagent_fork / list_subagent_models   @deepseek-ai/dsh-tool-subagent (packages/subagent/tool-subagent)
send_message / interrupt_agent / wait_agent / list_agents   @deepseek-ai/dsh-tool-subagent-control (packages/subagent/tool-subagent-control; list_agents is registered from src/list-agents.ts, wait_agent from src/wait-agent.ts)
team_task_create|get|list|update   @deepseek-ai/dsh-tool-agent-team (packages/team/tool-agent-team; Team mode on the root Session)
subagent_oar                   @deepseek-ai/dsh-experimental-tool-subagent-oar (packages/experimental/tool-subagent-oar)
session_send_message           @deepseek-ai/dsh-tool-session-control (packages/session/tool-session-control)
workflow                       @deepseek-ai/dsh-tool-workflow (packages/workflow/tool-workflow; needs workflowEngine from dsh-workflow-ptc)
ralph                          @deepseek-ai/dsh-tool-ralph (packages/experimental/tool-ralph; optional ralph bundle)
job_output / job_list / job_kill   @deepseek-ai/dsh-tool-jobs (packages/jobs/tool-jobs)
create_goal / get_goal / update_goal  @deepseek-ai/dsh-tool-goal (packages/goal/tool-goal)
exit_plan_mode                 @deepseek-ai/dsh-plan-mode (packages/plan/plan-mode)
ask_user_question              @deepseek-ai/dsh-tool-ask-user (packages/interaction/tool-ask-user)
todo_write                     @deepseek-ai/dsh-tool-todo (packages/todo/tool-todo)
web_search / web_fetch         @deepseek-ai/dsh-tool-web (packages/web/tool-web)
present                        @deepseek-ai/dsh-tool-present (packages/deliverables/tool-present)
schedule_create|edit|list|view   @deepseek-ai/dsh-tool-schedule (packages/schedule/tool-schedule; service @deepseek-ai/dsh-schedule in packages/schedule/schedule)
list_mcp_resources / list_mcp_resource_templates / read_mcp_resource   @deepseek-ai/dsh-mcp-resources (packages/mcp/mcp-resources)
enter_worktree / exit_worktree   @deepseek-ai/dsh-experimental-tool-worktree (packages/experimental/tool-worktree; forge-bundle)
document_convert / document_recalculate / document_render   @deepseek-ai/dsh-tool-document (packages/document/tool-document; after an Office skill loads)
lsp                            @deepseek-ai/dsh-tool-lsp (packages/lsp/tool-lsp)
change_host / list_host        @deepseek-ai/dsh-tool-exec-host (packages/experimental/tool-exec-host)
terminal_open|send|read|signal|close|list   @deepseek-ai/dsh-tool-terminal (packages/experimental/tool-terminal)
user_terminal_list / user_terminal_read   @deepseek-ai/dsh-terminal-panel (packages/experimental/terminal-panel)
list_session / list_workspace   @deepseek-ai/dsh-tool-session-list (packages/session-query/tool-session-list)
session_event_read|search|trace, session_search, session_trace  @deepseek-ai/dsh-tool-session-query (packages/session-query/tool-session-query)
plugin_manager                 @deepseek-ai/dsh-plugin-manager (packages/boot/plugin-manager; needs a profile context)
plugin_market                  @deepseek-ai/dsh-plugin-market (packages/boot/plugin-market)
im_history|members|read|read_file|read_image|reply|send|send_file  @deepseek-ai/dsh-im (packages/experimental/im)
stagehand_act|extract|navigate|observe|screenshot|tabs  @deepseek-ai/dsh-experimental-browser-use-stagehand-native (packages/experimental/browser-use-stagehand-native)
cordis_inspect                 @deepseek-ai/dsh-tool-cordis (packages/extensions/tool-cordis)
read_page / x_search           third-party modsearch bridge (not part of the official tree; exact version depends on the installation)
```

### Shipped Web/Desktop agent preset (standard)

Derived from `packages/bundle/web-app/presets/standard.patch.yml` at `dsh-v0.4.0-alpha.1` (a source read, not a runtime measurement). The standard preset mounts:

```text
apply_patch        ask_user_question  cordis_inspect  create_goal  document_convert  document_recalculate
document_render    edit  exit_plan_mode  get_goal  glob  grep  job_kill  job_list  job_output
list_agents        list_subagent_models  plugin_manager  present  pwsh|bash  read  read_image
schedule_create    schedule_edit  schedule_list  schedule_view  send_message  skill  subagent
subagent_fork      todo_write  update_goal  wait_agent  web_fetch  web_search  workflow  write
```

Notes: `interrupt_agent` is off in the standard preset (`interrupt: false`); `document_*` appear only after an Office skill loads; `plugin_manager` requires a profile context; `plugin_market` is mounted disabled. `apply_patch` is a derived registration that follows `edit` (same `dsh-tool-fs` instance), and `list_subagent_models` registers because the preset sets `modelDiscovery: true` on the spawn subagent. The base bundle adds `list_mcp_resources` / `list_mcp_resource_templates` / `read_mcp_resource`, and Team mode adds `team_task_*`. The PTC preset exposes only `run_code` directly and reaches the rest through the generated SDK bindings. Experimental bundles (forge worktrees, ralph, browser-use, IM, terminal) add their rows per deployment.

## Behavior Contracts and Mode Details

### fs-observation-policy (read/write/edit)

Owned by `@deepseek-ai/dsh-fs-observation-policy` + `@deepseek-ai/dsh-fs-local`. A per-session gate records each authoritative presence/absence observation (emit `fs/observed`) and derives write/edit guards from it. It is an opt-in row: shipped compositions leave it disabled, so unconditional mutations are the default. When enabled:

- `read` and `read_image`: no prior observation required; both record an observation.
- `write`: an unseen target or a confirmed-absent target becomes `createIfAbsent`; a confirmed-present target becomes `replaceIfVersion` at the observed version. An unobserved overwrite fails with `FS_NOT_OBSERVED`; drift fails with `FS_STALE_VERSION`.
- `edit`: always requires a prior observation — unseen fails with `FS_NOT_OBSERVED`, confirmed-absent with `FS_NOT_FOUND`; drift fails with `FS_STALE_VERSION`.
- Successful writes/edits emit `fs/observed` with the new version, so subsequent edits stay valid.

`apply_patch` registers when `applyPatch` resolves true; unset, it follows `edit`.

### Background execution and jobs

- `pwsh`/`bash` (and `subagent`, `workflow`) expose `run_in_background: true` only when the `ctx.jobs` service is assembled (base layer: `dsh-jobs-local` + `dsh-tool-jobs`). The call then returns a job id immediately.
- A foreground call whose `timeoutMs` expires is promoted to a background job (`promoteOnTimeout`, default true when backgrounding is enabled) instead of being killed; the result carries `kind: promoted` + `jobId`.
- `job_output` reads the output delta since the previous read, or the settled result of a final-output job; overflow spills to files named in the result. `job_list` lists the caller's jobs; `job_kill` terminates one. Completed jobs deliver an in-session notice ("Done; job_output.") — do not busy-poll.

### Subagent controls and the Team task board

- `@deepseek-ai/dsh-tool-subagent-control` provides `list_agents`, `send_message`, `interrupt_agent`, and `wait_agent`. `list_agents` takes no parameters and lists the caller's entire subagent tree (root, self, and every reachable continuable descendant) with names, descriptions, and status; a descendant's name is its path from the root, such as `reviewer/checker`. `send_message` and `interrupt_agent` take `agent` = one of those names. `wait_agent` takes `timeout_ms` (10000–3600000, default 30000) and waits for inbox input.
- `@deepseek-ai/dsh-tool-agent-team` adds only the shared task board: `team_task_create`, `team_task_get`, `team_task_list`, `team_task_update`. Team tools are offered only while the root Session enables Team mode. Teammates are created and reached through the ordinary `subagent`, `subagent_fork`, `send_message`, `list_agents`, and `interrupt_agent` tools.
- `subagent`/`subagent_fork` are `dsh-tool-subagent` instances configured with `provider: spawn|fork` and distinct `toolName`. `subagent_fork` omits model selection so children inherit the parent's route. Whether a delegation is continuable is a property of the provider (`subagentProvider.continuable`), not a tool option.

### workflow and ralph (conditional)

- `workflow` (`dsh-tool-workflow`) injects `workflowEngine`; the engine is provided by `dsh-workflow-ptc` (requires the Node TypeScript PTC runtime). Without the engine the tool does not register. Its description restricts use to work that actually fans out.
- `ralph` (`dsh-tool-ralph`) ships in the optional ralph bundle (`workflow-ptc` + `tool-ralph`), not in the standard preset; enable that bundle or an explicit row before relying on it.

### plan mode and exit_plan_mode

- `dsh-plan-mode` provides the `plan` session projection, the plan-policy prompt section, and the `/plan` command. The tool catalog stays identical across modes (request-cache stability); entering/leaving plan mode changes only the prompt section, not the tool set.
- `exit_plan_mode` stays registered while plan mode is inactive but errors outside it. It requires a markdown plan starting with a `#` heading, presents the plan through the user-questions channel as a `plan-review` card, and leaves plan mode only on approval. "Keep planning" returns the feedback and stays in plan mode.

### ask_user_question: blocking vs timed

- Default assembly: blocking — the tool pauses until a UI provider returns a human answer; the answer feeds back into the agent loop as an ordinary tool result.
- `mode: timed` assembly: adds `timeout` (seconds; `-1` waits indefinitely). On timeout the call resolves with `selected: []`, `pending: true`, a pending-notice message, and the questions stay answerable; the user's later reply arrives as an `answer_to_pending_question` user message. Pending is not permission to proceed.

### PTC vs native presentation

- `run_code` is the PTC-mode presentation transport, owned by `@deepseek-ai/dsh-tool-registry-ptc`. In PTC mode the catalog exposes only `run_code` as a directly callable tool, and every other tool is reached from inside the program through the SDK bindings (`tools.<name>`). In native mode all tool schemas go into the request directly.
- `tools.restrict`/`tools.guard` narrow/guard global tools for a calling agent scope; both are registration-plane abilities, not model-facing tools. Native vs PTC presentation is chosen by which registry plugin the preset mounts (`dsh-tool-registry-native` or `dsh-tool-registry-ptc`), not by a tool option.

### Skills and the /skill command

- The `skill` tool executes through `ctx.skills.list/get` with the caller's cwd/signal/scope. It returns `{ name, provider, resourceBase?, content }`, where `content` is the rendered `<skill_content>`.
- A user slash invocation injects the same rendered content as a user message at `agent/pre-step`.
- The available-skill catalog in the system prompt is refreshed per step from `ctx.skills.snapshot` filtered by model-invocability; when it is empty the guidance tells the model not to reuse names from earlier catalogs.

### Scheduling, MCP resources, and third-party bridges

- `schedule_create`, `schedule_list`, `schedule_view`, `schedule_edit` come from `dsh-tool-schedule` (the Host service is `@deepseek-ai/dsh-schedule`). `schedule_edit` also updates or deletes a task by id. The shipped Web `standard`, `cordis`, and `ptc` presets mount the tools; `minimal` does not. Reminders are host-persisted; a due occurrence is delivered as a follow-up in its target session.
- `list_mcp_resources` / `list_mcp_resource_templates` / `read_mcp_resource` come from `dsh-mcp-resources` and register into the consumer's tool scope per MCP server (`resources/list`, `resources/templates/list`, `resources/read`).
- `read_page` and `x_search` are registered by the third-party `modsearch` bridge as raw JSON-Schema tool definitions (no `output` schema) and are not part of the `@deepseek-ai/*` platform set; their presence and version depend on what the deployment installed.

### Tool output shape

- `defineTool` tools return a validated value against an `output.schema`; `output.render` maps `(args, value)` to the human-facing content, and `output.presentationMeta` projects card metadata. The Web GUI derives cards from the call record and the rendered content; `presentCall`/`presentResult` (when declared) are optional pure-render descriptors for host-local consumers and are never invoked by the scheduler.

## How Assembly Decides the Tool Set

Three layers, applied in order — later layers override earlier ones:

```text
1. bundle layers: each bundle's package.json "dsh.bundle" patch (e.g. @deepseek-ai/dsh-base/cordis.patch.yml,
   @deepseek-ai/dsh-web-app/cordis.patch.yml + presets/*.patch.yml, experimental bundles)
2. session preset: dsh-web-app presets (minimal / standard / ptc) mounted per session
3. profile patch: <dshHome>/profiles/<profile>/cordis.patch.yml
```

- `tool-bash` is disabled on Windows and `tool-pwsh` is disabled off Windows (via `!!js process.platform` guards).
- The web surface keeps the skill registry, goal service, session driver, subagent registry, and their backends on the host plane and lets each session mount a preset for the model-facing tools.
- The forge bundle mounts the worktree service and `enter_worktree`/`exit_worktree` together; the ralph bundle mounts `workflow-ptc` and `ralph` together; the Team service and `team_task_*` are separate rows.

## Constraints and Habits

- Sandbox defaults to `danger-full-access`, but still annotate file paths in skills as absolute or resolvable relative to `cwd`.
- Unix aliases like `ls -la` / `head` are unavailable in PowerShell; use `Get-ChildItem` / `Select-Object -First N`.
- `pwsh` paths use native Windows form (`<drive>:\...`), read environment variables through the PowerShell environment provider; managed `DSH_*` variables expose harness facts. A force-killed command settles as `[exit code: 1]` without a signal marker — treat it as an interruption, not a failure.
- Every `waterfall` event listener must call `next()`, or downstream short-circuits.

## Minimal Example

```text
User: Help me add a retry tool
Model: Using brainstorming to clarify requirements
       -> call skill(name="brainstorming")
       -> follow the skill's flow to ask questions, classify Spike/Bounded/Architectural
       -> after design approval, call skill(name="writing-plans") to slice
       -> dispatch subagent(prompt="implement task-03...") per slice and track with todo_write
```

## Re-verification Notes (edit this page, not the runtime)

- Every row above was read from `dsh-v0.4.0-alpha.1` of the official checkout, primarily its generated
  `docs/tool-catalog.md`, plus the preset and bundle patch files cited per section.
- When a DSH upgrade changes a package, re-check that package's `lib/*.js` for the tool name, schema,
  and assembly condition before trusting this page; on conflict, update this page.
- The preset list is a source read, not a guarantee: it is the tool set the standard preset mounts,
  and bundle/profile layers can add or remove rows.
