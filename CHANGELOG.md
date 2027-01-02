# Changelog

All notable changes to QuickForge will be documented in this file.

## [2.8.2] - 2027-01-02

### Added

- **Session operation locking and multi-client coordination.** Added per-session operation locking (`session-operation-lock`) and refined session lease conflict handling across prompt submission, rollback, and lifecycle routes.
- **Redesigned Custom Providers settings and Toast notification system.** Overhauled custom provider management with split list/detail panes and model row controls, added mobile settings sub-navigation, and upgraded toast notifications.
- **Pure-SVG Bot mascot series with interactive reactions.** Rebuilt the Bot mascot library as a cohesive pure-SVG system, including a triple-click cat hiss/scratch interaction.

### Changed

- **Read-only tool batching, change layering, and unified bottom status capsule.** Aggregated consecutive read-only tool calls in the chat timeline, separated file-change summaries, and unified active-turn indicators into an adaptive bottom status capsule.
- **Workflow run detail layout overhaul.** Redesigned the workflow run detail page with concurrent group tracks and bottom drawer interactions.
- **Minimalist mobile H5 interface refresh.** Updated the mobile H5 experience with frosted-glass surfaces, cleaner top-bar scroll isolation, neutral-gray user bubbles, crisp composer borders, and single-line file-change cards.

### Fixed

- Fixed search/read tool expansion chevron overlap in the chat timeline and switched duration display to hover.
- Improved Bot reflection stability and diagnostic logging, and eliminated false-positive SSE slow-request warnings on the server.
- Removed redundant explanatory text in the chat process filter bar, removed selection shadow on the mobile sidebar, and cleaned up dead branches and low-value test assertions.

### Released

- Prepared `@shawnstack/quickforge@2.8.2` for npm publishing with the `latest` tag.
- Offline release tarball: `package-offline/shawnstack-quickforge-2.8.2.tgz`. Installation resolves dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.8.2.tgz
  ```

## [2.8.1] - 2026-12-31

### Added

- **Paired LAN device aliases and dedicated Nearby Devices tab.** Added editable custom aliases for paired LAN devices, separated nearby device discovery into a standalone tab, and improved direct navigation to LAN pairing settings.
- **Direct HTTP probing for paired LAN hosts.** Added direct HTTP health probing (`lan-host-probe`) alongside multi-interface UDP discovery improvements to keep paired host reachability accurate across networks.

### Changed

- **Unified sidebar with first-class Bots section and collapsed quick rail.** Replaced the hard Chat/Bot mode toggle with a unified sidebar that promotes Bots to a first-level section, adds a collapsed quick-access rail, and guards Bot workspace loads against stale responses.
- **Built-in browser viewport input, responsive toolbar, and wide-screen split gating.** Upgraded live browser input and viewport controls, made the preview toolbar responsive across narrower widths, and refined wide-screen split gating for the Workspace Inspector.

### Fixed

- Fixed diff statistics and duration spacing/alignment on edit/write file tool rows in the chat timeline.
- Improved multi-NIC UDP LAN discovery reliability and incoming pairing state handling.

### Released

- Prepared `@shawnstack/quickforge@2.8.1` for npm publishing with the `latest` tag.
- Offline release tarball: `package-offline/shawnstack-quickforge-2.8.1.tgz`. Installation resolves dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.8.1.tgz
  ```

## [2.8.0] - 2026-12-30

### Added

- **LAN peer discovery, one-way pairing, and hot host switching.** Added LAN peer discovery, strict one-way device pairing, in-app zero-reload host switching with isolated caches, and a redesigned LAN computer switcher and network pairing settings UI.
- **Independent Bot reflection subagent with snapshots and rollback.** Upgraded Bot reflection into an isolated subagent workflow with workspace snapshots and one-click rollback support.
- **SQLite persistence for Workspace Inspector and Side Chat.** Persisted per-session Workspace Inspector open state, all 12 tab types, and Side Chat history in SQLite (`session_inspector_states` and `session_side_chats`) with per-session LRU caching, async history hydration, and explicit clear support.
- **Single-turn, Side Chat, and scope-selectable offline HTML export.** Extended offline HTML exports to single assistant responses and Side Chat transcripts, and added `ExportMenuPopover` to choose between "Questions & Answers" and "Answers only".
- **Built-in browser large-page viewport adaptation.** Added viewport scaling and adaptation for large web pages in the built-in browser tab.
- **Sidebar update pill with retry loop.** Redesigned the sidebar update entry into an inline light pill with a unified confirmation and failure-retry flow.

### Changed

- **Unified settings pages.** Merged memory settings and redesigned the SSH, Worktree, and screensaver settings views.
- **Streamlined system prompt and tool descriptions.** Trimmed redundant system prompt and built-in tool wording for leaner context usage and documented testing invariants.

### Fixed

- Fixed LAN proxy write requests and SSE subscriptions aborting prematurely after request body consumption.
- Fixed new-project creation not automatically opening a fresh conversation and hardened project-switching against race conditions.
- Fixed session title generation prompt limits and output normalization, and unified focus border shadows across new and existing chat composers.

### Released

- Prepared `@shawnstack/quickforge@2.8.0` for npm publishing with the `latest` tag.
- Offline release tarball: `package-offline/shawnstack-quickforge-2.8.0.tgz`. Installation resolves dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.8.0.tgz
  ```

## [2.7.5] - 2026-12-28

### Added

- **Browser history and live session recovery.** Added persisted browser action history, history inspection, and live browser session recovery across the unified browser tab.
- **AI retry diagnostics.** Added resilient AI stream retries, retry-aware HTTP logging, and timeout budget coverage for transient provider failures.

### Changed

- **Unified browser workspace entry.** Merged the AI browser entry into a single browser tab with shared live viewport, action history, and multi-session coordination.
- **Chat interaction polish.** Standardized tool-call icons and running-state presentation, and refined composer, inline intent, and mobile interaction details.

### Fixed

- Fixed browser history persistence, session state transitions, provider retry behavior, and related workspace/chat rendering edge cases.

### Released

- Prepared `@shawnstack/quickforge@2.7.5` for npm publishing with the `latest` tag.
- Offline release tarball: `package-offline/shawnstack-quickforge-2.7.5.tgz`. Installation resolves dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.7.5.tgz
  ```

## [2.7.4] - 2026-12-28

### Added

- **Mobile server connection flow.** Added the mobile server add form and refreshed the remote connection experience for narrow screens.
- **Live browser session coverage.** Added live browser viewport behavior and browser wiring tests for multi-session synchronization.

### Changed

- **Accessible dialogs and focus management.** Reworked the shared dialog, prompt, confirmation, focus-trap, and modal-isolation primitives to improve keyboard behavior and accessibility across the application.
- **Mobile Liquid Glass polish.** Refined mobile sheets, composer layout, settings, preview controls, Git worktree dialogs, and workspace navigation with consistent responsive styling and interactions.
- **Browser preview controls.** Improved live browser viewport controls, preview menus, event bridges, and browser session coordination.

### Fixed

- Fixed UI accessibility semantics, focus handling, mobile overflow and touch interactions, browser preview state transitions, and related workspace, SSH, Git, settings, sharing, skills, and terminal surfaces.

### Released

- Prepared `@shawnstack/quickforge@2.7.4` for npm publishing with the `latest` tag.
- Offline release tarball: `package-offline/shawnstack-quickforge-2.7.4.tgz`. Installation resolves dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.7.4.tgz
  ```

## [2.7.3] - 2026-12-25

### Added

- **Offline HTML exports.** Export full conversations or individual final assistant responses as self-contained single-file HTML archives with native cards, KaTeX fonts, and code highlighting, while excluding raw tool payloads and private blocks.
- **Mobile H5 Liquid Glass experience.** Added floating translucent navigation, dynamic task island, mobile Git change review sheets, touch-friendly multiline Enter, full-access confirmation, and improved upward scroll history recovery.
- **Multi-session isolated browser MCP.** Upgraded the built-in Chromium runtime to run isolated `BrowserSession` contexts across the user browser, Agent sessions, and subagents in parallel without sharing a global queue.
- **Live Bot runtime details.** Added an inline live "Process details" anchor during Bot generation, streamed real-time `message_start` / `message_update` snapshots into the right-side `bot-process` tab, and reused the same tab across streaming-to-completed turn transitions.

### Changed

- **Parallel composer predictions.** Decoupled inline ghost predictions and suggestion pills into independent toggles (`inlineEnabled` / `pillsEnabled`, both enabled by default) with separate dismissal states.
- **Streamlined Remote-SSH projects.** Unified host connection and project creation around a single remote project model, loaded remote `AGENTS.md` / `CLAUDE.md` on demand at turn boundaries, and removed the unused session-level `executionTarget` path.
- **Goal v2 consolidation and Bot gating.** Removed the legacy Goal runner and `goal_report` tool in favor of Goal v2, disabled Todo/Goal capabilities for Bot sessions, and switched active-Goal error actions to open the Goal card instead of an invalid retry.
- **Longer memory note names.** Raised the memory note filename limit from 60 to 100 characters while keeping existing longer files readable, recallable, and archivable.

### Fixed

- Fixed Bot pinned summary recent-activity items failing to collapse after expansion, Agent Profile validation edge cases, and workspace reader missing-file messaging and retry behavior.
- Fixed workspace reader semantic color class parity and release test harness stability across scheduled command, agent route, and composer inline prediction suites.

### Released

- Prepared `@shawnstack/quickforge@2.7.3` for npm publishing with the `latest` tag.
- Offline release tarball: `package-offline/shawnstack-quickforge-2.7.3.tgz`. Installation resolves dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.7.3.tgz
  ```

## [2.7.2] - 2026-12-23

### Fixed

- **Desktop builds.** Restored the missing `@emnapi/core` and `@emnapi/runtime` 1.11.3 peer entries in the lockfile so clean installs work with newer npm versions. This release supersedes the failed 2.7.1 desktop build and includes its browser update fix and Linux x64/ARM64 terminal support.
- If the update button in an older npm installation reports `Illegal invocation`, run `npm install -g @shawnstack/quickforge@2.7.2` after npm publication, then restart QuickForge.

### Released

- Prepared `@shawnstack/quickforge@2.7.2` for npm publishing with the `latest` tag.
- Offline release tarball: `package-offline/shawnstack-quickforge-2.7.2.tgz`. Installation resolves dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.7.2.tgz
  ```

## [2.7.1] - 2026-12-23

### Added

- **Linux terminal support.** Runtime and offline packages now ship x64 and ARM64 PTY binaries for glibc 2.28 or newer. Added rebuild, tarball and Linux desktop package checks. Alpine/musl is not covered.
- **Composer predictions and file access.** Accept inline suggestions with Tab. Desktop chats can reference non-image files directly with session-scoped, read-only access.
- **Git and previews.** Expanded the Git workbench, added a built-in Windows-MCP connector and PPTX previews, and connected the browser pane and browser tools to the same live page.

### Changed

- Simplified first-time model setup and new-chat guidance. Working memory and dreaming now default to enabled while respecting existing opt-outs. Updated SSH, turn handoff and context usage defaults.
- The sidebar and About page now share update checks, confirmation and retry behavior. Version details and installation are separate actions, and skipping a version only hides its sidebar reminder.

### Fixed

- **Browser updates.** Fixed `Window.fetch: Illegal invocation` during installation and restart polling. If an older npm installation cannot update in the UI, run `npm install -g @shawnstack/quickforge@2.7.1` and restart QuickForge after this version is published.
- Kept queued messages until the server confirms delivery, preserved evidence when subagents or workflows exit abnormally, and corrected Markdown formula rendering and inline suggestion alignment.

### Released

- Prepared `@shawnstack/quickforge@2.7.1` for npm publishing with the `latest` tag.
- Offline release tarball: `package-offline/shawnstack-quickforge-2.7.1.tgz`. Installation resolves dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.7.1.tgz
  ```

## [2.7.0] - 2026-12-22

### Added

- **Scheduled and manual Bot reflection with in-chat progress timeline.** Added automatic and manual Bot self-reflection, an inline 5-step reflection progress timeline in Bot chats, automatic merging of duplicate Bot memories, memory review and snapshot recovery, and scrollable heartbeat details.

- **Dedicated Bot process tab, live pinned summary, and Bot mode capability gating.** Moved Bot intermediate execution steps into an isolated per-turn right-side `bot-process` tab, simplified the Bot sidebar while displaying live status and away-period activities in the pinned summary, and hid file-change UI surfaces in Bot mode via the `fileChanges` capability bit.

- **Parent-model inheritance and latest-turn delivery reading in `quickforge-api`.** Updated `qf-api` sub-session spawning to inherit the parent session's `modelRef` by default and added support for reading the latest turn result from spawned sub-sessions.

- **Custom tool-row hover popovers and CI consistency gates.** Replaced native browser `title` tooltips on chat tool rows with custom hover popovers, and added a CI `gates` job enforcing `npm run check:wiki:strict` and `npm run check:release`.

### Changed

- **Refined desktop and mobile chat ergonomics.** Narrowed wide chat content width to `72rem` and set it as the default, connected composer typography to shared font-size tokens, disabled pinned-summary dragging while shifting chat content aside when expanded, converted the top-left brand icon into a sidebar toggle, and improved mobile H5 ergonomics (`ask_user` inline answering, connector labels, narrow-screen file-change card actions menu, and composer-aligned empty-state project picker).

- **Faster Windows desktop installer checks and slimmer desktop bundle.** Sped up Windows desktop installation checks and trimmed unnecessary desktop package contents.

- **Rewrote README showcase and cleaned up dead code/i18n keys.** Refreshed `README.md` with six real-UI showcase visuals matching QuickForge's design language, removed 53 unused i18n keys and dead frontend exports, aligned share-dialog icon styling, resolved wiki line-claim drift, and ignored `.tmp-*` directories.

### Fixed

- **Hardened server persistence rollback and route validation.** Rolled back in-memory state and returned `503` without broadcasting stale events when persisting session titles, `accessMode`, or `executionTarget` fails; defaulted audit query `limit` to 50; returned `400` on malformed encoding in dreaming routes; and waited for both `notes` and `experiences` restores to finish before reporting snapshot-restore errors.

- **Fixed frontend draft recovery, cache races, and desktop/Bot visual polish.** Preserved drafts restored after send failures across flush paths, added generation guards to the slash-command catalog cache, disabled retry and access-mode controls on shared pages, preserved 40% divider opacity in `BotPinnedSummary` with `color-mix`, and darkened Windows native caption button backgrounds with modal backdrops.

### Released

- Prepared `@shawnstack/quickforge@2.7.0` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.7.0.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.7.0.tgz
  ```

## [2.6.2] - 2026-12-18

### Added

- **Remote-SSH persistent daemon with full-chain remote execution.** Added a resident remote daemon, Remote-SSH session isolation, remote runtime compatibility for older systems (glibc-based build selection, remote-first download, PATH injection), a unified Git Worktree settings page with global/project-level configuration, and per-project isolation for plugin registries.

- **Chat content width setting (standard / wide).** Added an appearance setting that widens messages and the composer of existing conversations in real time and synchronizes across tabs, while the new-chat empty state keeps the standard width.

- **SSH feature master switch.** Added a global SSH toggle that immediately hides the SSH entries in the chat top bar and the directory picker when disabled.

- **Brand icon refresh and shared `QuickForgeBrandIcon` component.** Redrew the desktop, PWA, and favicon icons as a hollow prism-bolt mark, extracted the inline SVG copies into a theme-aware shared component, and aligned the startup splash icon with the same geometry.

- **Richer new-chat greetings.** Extended greeting slots to six periods and layered Monday-morning, Friday-wrap, and weekend occasions, avoiding repeats between consecutive new chats.

### Changed

- **Optimized mobile connection and display experience.** Refined the mobile connection page, error pages, and Android system-bar theme syncing, and trimmed non-core mobile features with zero desktop impact.

- **Opened local files outside the project root from chat.** Allowed opening absolute local file paths outside the workspace from conversations instead of blocking them at the workspace boundary.

### Fixed

- **Hardened the SSH transport layer and daemon.** Fixed transport bootstrap crashes, disconnect revival, stream crash guards, path traversal, sandbox bypass, frame-limit tunnel teardown, atomic startup, bounded reclamation, environment passthrough, short-task races, LAN auth, Git status / Worktree isolation, PTY pre-subscription, and reconnect routing.

- **Fixed SSH frontend state and SSE sync races.** Resolved state synchronization races, form field clearing, dialog cross-talk, and reconnect interactions.

- **Fixed workbench, screensaver, and Bot state races.** Resolved invisible screensaver overlays, settings loading / editing races, Bot drawer cross-talk, Bot mascot transient action stalls, praise cross-talk, and four process-collapse state mismatches.

- **Fixed inline-card and rollback persistence.** Resolved shared-session rollback card cleanup, cross-turn cross-talk, stale response re-injection, `allow-custom` cross-layer contracts, single-window PATCH/POST version races, sentinel leaks, and offline lockups.

- **Fixed chat retry and Git frontend races.** Resolved error retry counter resets, stalls, failed resend into old turns, Git single-flight zombie requests, and workspace Markdown `projectId` isolation.

- **Fixed workspace and frontend navigation edge cases.** Resolved Monaco reader scroll state overwrites, line-number jumps, lazy-load caches, error refresh states, review-view file tree positioning, encoded colon links, `BotMemorySection` failure guards, long-conversation next-intent offsets, and file tree expansion races.

- **Fixed plugins registry caching.** Changed the registry to a per-project isolated LRU cache and added `serverBootId` baseline resets and cold-start recovery.

- **Test hardening.** Updated the SSH e2e background-command assertion to wait for the `phase: 'exit'` notification instead of the first `onBackgroundExit` callback.

### Released

- Prepared `@shawnstack/quickforge@2.6.2` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.6.2.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.6.2.tgz
  ```

## [2.6.1] - 2026-12-16

### Added

- **Direct sidebar update confirmation and unified About page update state.** Added one-click update confirmation directly in the sidebar footer, backed by shared update-runner orchestration and synchronized status presentation across the sidebar and About settings tab.

- **Next-intent suggestions beneath chat turns.** Added contextual next-step intent recommendations combining a deterministic rule layer, inline trailing-tag piggybacking, and an optional independent model bypass.

- **Enhanced workspace sidebar code reading and navigation.** Improved sidebar code viewing ergonomics, added stale-response race guards for async file loads, and supported direct line-number jumps.

- **Bot inbox/backup enhancements, `ask_user` boundary hardening, and inline card upgrades.** Strengthened Bot inbox handling and backup coverage, tightened `ask_user` interaction boundaries, upgraded inline card capabilities, and refined main interface and link interactions.

### Changed

- **Polished visual design across workbench, chat, and settings.** Refined the light-mode neutral palette, single-line composer focus styling, floating sidebar selection states, quiet breadcrumb header, click-to-open context usage popover, in-chat agent summary/running indicators, console/terminal display, and dark-mode alignment across settings, modals, workbench, Bots, and workspace views, while cleaning up obsolete design drafts and prototypes.

- **Trimmed system prompts, subagent rules, and built-in tool descriptions.** Reduced core prompt overhead and fixed semantic inconsistencies across instruction layers and tool definitions.

- **Deduplicated Git status queries across frontend and server.** Reused `full` Git status caches and in-flight requests for `light` status lookups on the frontend and added server-side single-flight coalescing per repository and mode.

### Fixed

- **Hardened server security boundaries.** Strengthened Host/CSRF/CSWSH checks, symlink/command-injection/grep guards, `/api/models` SSRF protection, and terminal WebSocket race handling.

- **Fixed SSE, background command, MCP/Plugins, and route edge cases.** Resolved early SSE disconnect 409 lockups and dropped frames, background command mis-termination and leaks, MCP/Plugins lifecycle leaks, manual scheduled-task run hangs, LAN TTL token clearing, preview double-header writes, and 404/`URIError` status mapping.

- **Fixed frontend, Git, and inline-card race conditions and regressions.** Resolved terminal reconnect and cross-project mix-ups, document preview switching, pooled card and session pagination races, Git branch switch/create single-flight failures, rename stats and unborn HEAD handling, fake inline-card submission freezes, draft-session 404 requests, history resync hot paths, external link safety, immediate context-ring setting updates, Goal internal message filtering in turn navigation, and mascot row-occupancy test assertions.

### Released

- Prepared `@shawnstack/quickforge@2.6.1` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.6.1.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.6.1.tgz
  ```

## [2.6.0] - 2026-12-15

### Added

- **Pluggable built-in `inline-cards` plugin and interactive chat cards.** Added the built-in `plugins/inline-cards` plugin (replacing the legacy `hello-ui` example) with `<card>` parsing, SQLite-backed state persistence and submission receipts, live SSE updates, context-compaction awareness, system prompt integration, and enable/disable controls in the Plugins page.

- **Upgraded `simple-intelligent-ui` to `^0.2.1` with v0.2 components and streaming preview.** Adopted v0.2 card capabilities including `tabs`, `carousel`, `collage`, `flashcards`, `slider`, `rating`, `checklist`, paged cards, local `{formula}` / `<calc>` / `<when>` expressions and computed trend curves, live streaming preview rendering, and refreshed `inline-cards` skill documentation.

### Changed

- **Redesigned chat turn error presentation with categorized diagnostics.** Classified timeout, interrupted-stream, rate-limit, context-limit, auth, quota, server, network, and abort errors with structured titles, concise summaries, actionable hints, human-readable durations, unified React `TurnErrorLine` rendering, and raw-error expand/copy/retry actions.

- **Cleaned up obsolete scripts and legacy test/design artifacts.** Removed `deploy.bat`, retired benchmark scripts (`scripts/session-index-query-benchmark.mjs`, `scripts/sqlite-synchronous-benchmark.mjs`), `tests/frontend/__probe-trace.test.ts`, and unused error-display screenshots, and synced related wiki and architecture docs.

### Fixed

- **Prevented screensaver exit clicks/keys from leaking into chat and refined standby wake-up.** Consumed pointer and keyboard events when exiting classic screensaver or preview mode so inputs do not trigger underlying chat controls, and added `wakeWorkbenchScreensaver` for direct standby interaction.

### Released

- Prepared `@shawnstack/quickforge@2.6.0` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.6.0.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.6.0.tgz
  ```

## [2.5.5] - 2026-12-14

### Added

- **Multi-shape Bot mascot system, interactive expressions, and whisper micro-bubble status symbols.** Added 4 selectable Bot mascot shapes (`mochi`, `deskbot`, `cat`, `classic`) with shape-specific accessories and automatic normalization for legacy records; upgraded `BotMascot` with `useId`-scoped SVG defs, subtle cursor gaze-following, distinct `waiting` and `alert` states with click-to-jump navigation, independent whisper micro-bubble symbols for all 8 states, and upgraded Bot settings/creation dialogs with an interactive 7-state preview showcase, unmount-safe flush saving, and collision-avoiding defaults.

- **Result-first display mode for Bot conversations.** Added `processDisplayMode` (`standard` / `result-first`) so Bot chats prioritize final answers by default and allow expanding or collapsing intermediate processing steps on demand.

### Changed

- **Deduplicated system instruction sources and trimmed prompt footprint.** Removed duplicated instruction sources across project configuration, subagents, and `/instructions` routes, and tightened system prompt wording, memory tool guidance, and `quickforge-api` skill prompts.

### Fixed

- **Hardened command/terminal timeout handling and process-tree cleanup.** Validated `run_command` total and `idleTimeoutMs` inputs so empty or non-positive values no longer fall back to overly short timeouts, strengthened Windows `taskkill /T` fallback cleanup, improved workflow `tool()` timeout/abort detection, hardened POSIX hook detached handling, and guarded PTY reconnect grace periods against `NaN`.

- **Fixed adaptive image preview sizing and local file path resolution.** Improved `WebPreviewContent` image fit/zoom controls and container bounds, and fixed workspace-aware local path resolution across `AttachmentOverlay`, `CodeBlock`, and `useChatFileOpener`.

### Released

- Prepared `@shawnstack/quickforge@2.5.5` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.5.5.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.5.5.tgz
  ```

## [2.5.4] - 2026-12-14

### Added

- **Memory recall metadata, two-stage dreaming review, and server-side experience pagination.** Working memory and experience notes now record recall counts and recent recall timestamps, dreaming runs add a two-stage curation and verification pass, and the experience library supports server-side paging and sorting with proper tool-policy gating.

### Changed

- **Completed React-native chat architecture and streaming performance optimizations.** Process folding (including `SubagentTrace`), message action bars, turn error lines, turn artifact cards, goal iteration dividers, and per-tool live result subscriptions (`useSyncExternalStore`) now render natively in React, removing imperative DOM process folding and redundant top-level rerenders. Streaming updates also gain batching, lazy tool card rendering, decoration fast paths, and chunked rendering for long Markdown outputs.

- **Refreshed README overview and package metadata.** Updated `README.md` feature documentation and `package.json` metadata.

### Fixed

- **Hardened Electron desktop security, embedded AI browser, cross-platform UI, and Windows file manager integration.** Added main-window navigation guards, `openExternal` protocol allowlisting, IPC origin checks, clean resource teardown on exit, serialized embedded browser calls with CDP timeout recovery and DNS-backed private-network checks, cross-platform titlebar/tray/IPv6 fixes, NSIS installer patching, and reliable Windows Explorer file selection/foreground activation plus memory file open-path boundary checks.

- **Hardened attachments, slash commands, and composer workflows.** Added CSP sandbox/attachment isolation on `?raw=1` attachment responses, `/prompt` attachment sanitization, project/session path boundary validation on `/api/project/open-path` and text attachments, image Base64 deduplication with a 32 MB total upload guard, race-safe large-paste/drag handling, attachment preservation on edit-and-resend, thumbnail ref-counting and offscreen DOCX cleanup, accurate disk-attachment token and compaction sizing, unified built-in command lists, race-safe project command settings saves, and queue/steer safeguards.

- **Hardened `run_command` execution, error propagation, and process-tree cleanup.** Propagated `isError` and non-zero exit codes consistently across tool wiring and UI renderers, prevented active background tasks from being evicted at the history cap, blocked background execution in subagents and direct tool routes (with HTTP disconnect abort wiring), hardened command log naming and stream closing, unified process-tree termination without listener leaks, and added chunk-safe UTF-8/GB18030 decoding with incremental `\r` preview buffering.

### Released

- Prepared `@shawnstack/quickforge@2.5.4` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.5.4.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.5.4.tgz
  ```

## [2.5.3] - 2026-12-11

### Fixed

- **Goal v2 continuation during streaming human turns no longer disarms prematurely.** When a goal control tool creates, resumes, or edits an active goal mid-turn, automatic continuation is deferred until the current turn finishes persisting instead of starting the idle wait while streaming is still in progress; aborting pauses the goal cleanly, persistence or turn errors disarm it, and normal completion schedules the next round (or blocks at the round limit).

- **Goal control tools bypass unnecessary approval prompts and sync same-revision state changes.** `get_goal`, `create_goal`, and `update_goal` are now exempt from tool approval alongside `todo_write` and `goal_report`, and the frontend `GoalStateController` updates whenever `phase`, `activation`, `runtime`, or `status` changes even at the same `revision`.

### Changed

- **Enforced a 500-effective-line limit across source and test files.** Oversized frontend, server, and test files were split into focused submodules, and ESLint now enforces `max-lines: 500` (ignoring blank lines and comments, with only `src/lib/i18n.ts` exempt).

### Released

- Prepared `@shawnstack/quickforge@2.5.3` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.5.3.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.5.3.tgz
  ```

## [2.5.2] - 2026-12-10

### Added

- **Adaptive workbench for workspaces with no active schedules.** When there are no bots or scheduled tasks — or when existing bots have heartbeats turned off and no pending schedules — the workbench automatically opens in a "Recent Work" view showing the running or most recent conversation, today's activity rhythm, searchable and filterable recent conversations (excluding internal bot/task chats, with non-pinned backfill when pinned chats fill the first page), active projects with today's token mix and one-click new chat, and quick session inspection/pinning. Workspaces with active schedules still default to the dispatch queue and gain a "Dispatch Queue / Recent Chats" toggle.

- **Turn-based `/summary` handoff reminders and automatic bot compaction.** Settings → Default options adds a turn-based handoff option (off by default, with configurable suggested turns and optional force turns). Regular conversations show a lightweight confirmation strip above the composer once the suggested turn count is reached, and can automatically hand off to a new summarized chat on the next completed turn once the force threshold is reached; bot sessions keep their fixed session ID and automatically compact in place on the server at the suggested turn threshold.

- **One-click manual compaction from the context usage popover.** The context gauge tooltip now includes a "Compact context" button that sends `/compact` through the composer flow and tracks completion status with a start watchdog.

- **`/summary` shows progress while it runs.** The chat area shows "Summarizing context for handoff" (the same row compaction uses) while the summary is generated, and it is replaced by the new chat once the summary is ready. Before, only a generic waiting bubble was shown.

### Changed

- **`/summary` no longer waits for an AI title.** The forked chat opens right away with `Compacted: <source title>` and the AI title is written in the background from the summary text; the prefix is not stacked when the source title already carries it, and a rename the user makes in the meantime wins over the late AI title.

- **`/summary` stops re-reading the whole conversation once it has been compacted.** Its input now uses the same rolling window as `/compact`: the previous summary plus everything after the last compaction point (and reuses the existing summary directly without re-summarizing when nothing new needs to be compacted). A long chat that was already compacted no longer pays for its full history again, and can no longer overflow the model window at that step. The notice still counts the full conversation, so "原 N 条消息" keeps its meaning.

### Fixed

- **Cold historical conversations no longer drop context usage on load.** Acquiring the write lease on a cold session no longer bumps `stateVersion` ahead of the `/state` response, and SSE `state` frames reliably refresh context usage and background title updates.

- **Editing and resending a message no longer triggers an immediate false completion notification.** Stale run-completion frames from a rolled-back turn are ignored once rollback and resend begin.

### Released

- Prepared `@shawnstack/quickforge@2.5.2` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.5.2.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.5.2.tgz
  ```

## [2.5.1] - 2026-12-09

### Added

- **Background command results show up in the conversation.** When a background command finishes, a one-line summary (status, command, exit code, duration) is added to the chat and can be expanded to the full output; it does not take a slot in the turn rail.

- **Pasting a file inserts its path instead of uploading it.** In the desktop app, a file copied from the file manager is pasted as a path chip; on the local web app under Windows the path is resolved by file name from the clipboard. Presentations and other office files open in their native application when clicked (downloaded instead on remote or mobile access).

- **Several smaller additions.** The experience-library list in Settings is paged (20 per page) and each note shows how often it has been used and when; the `quickforge-api` skill gains `projects`, `project-create` and `project-open`; the "start-up at login" switch can be found from settings search and explains itself on platforms that do not support it.

### Changed

- **The workbench is now a dispatch console.** The old tower board is gone. The top bar carries a flip clock, a runway light strip and a reminder band; the left column shows the next item with a progress ring and a six-hour timeline plus the queue; the right column shows "now", "today", "recently finished" and the bot fleet. The "material" concept and its switch are removed; standby follows the global theme.

- **Several windows can be open at once.** The single-window guard is gone; two windows clicking the same approval card no longer produce an English error. Both windows still share one "current project".

- **The conversation trace is now behind a setting that is off by default.** After upgrading, the view switch in the toolbar disappears until "Show conversation trace" is turned on in settings.

- **Long conversations render a larger window.** First screen 12 turns, 12 more per scroll-up, up to 36 turns / 480k characters (the enable threshold is unchanged).

- **Large tool results are loaded on demand.** Tool output above 64 KB is sent to the browser as its first few kilobytes plus a "Load full output" button; the full text is fetched when the button is pressed and is always re-fetched in full before a conversation is forked, so a fork still gets the complete history.

- **Bot sessions release memory when idle.** A bot session that has been idle for ten minutes is recycled and restored on its next heartbeat (the server working set was dominated by these). Existing sessions pick this up after their first rebuild.

- **The built-in `quickforge-api` skill is always on and no longer listed among the skills.** Two parts of the system prompt are only injected when that skill is present, so switching it off silently removed a whole class of capability. It is now treated as product capability: always included, hidden from the skills list, still available as `/skill quickforge-api`.

- **Bots hand project research to a sub-session too, not just implementation.** The heartbeat line now names research (reading code, tracing call chains, running tests) as project work and requires `--project <id>`; the same rule is injected into a bot session's system prompt.

- **When you step away, you choose what takes over the screen.** After the idle time (10 minutes by default) the console fills the screen in night standby; a new "Idle screen" choice in Settings keeps that or brings back the classic flip-clock screensaver.

- **Memory curation retires finished notes.** One-off notes that say "committed" / "delivered" are archived; a status line that has gone stale is rewritten instead of left to mislead.

- **Smaller changes.** The bot mode hides the turn rail; the share dialog, public share page and several settings dialogs show their errors in the interface language instead of English.

### Fixed

- **Renaming a conversation no longer fails with 409.** The rename request now carries the session's write lease; the title follows the server.

- **Tool cards render their details only when opened.** A collapsed card no longer pre-builds thousands of log rows. In the sub-agent detail panel the command output is therefore behind the card header until you open it.

- **The context gauge estimates CJK text and code properly, and compaction no longer waits for a provider that never reports usage.** The local estimate used `chars / 4`, which is right for English prose but under-counts Chinese by half (every mainstream vocabulary packs about 1.5 Chinese characters per token; cl100k packs one) and code/JSON output by a fifth (about 2.9 characters per token on o200k and DeepSeek). A 560-message session with mostly tool output read 23% low against the provider's own number. Text is now counted per character class: 0.6 tokens per CJK character, one token per 3.5 other characters, 1200 per image; the same session now reads 6% low, and English prose is over-estimated by about half, which only makes compaction fire a little earlier. Sessions whose provider returns no `usage` used to show no occupancy at all and never auto-compacted; they now fall back to the local estimate (labelled "local estimate" in the hover), which also drives the compaction gate. The estimate only covers the messages that would actually be sent (summary plus new turns after a compaction), and a compaction is still refused when nothing new has arrived since the last one.

- **Manual `/compact` shows "organising context" while it runs, and `/compact` / `/summary` wait up to five minutes.** Both are synchronous on the server and used to share the 30-second limit of an ordinary message, so on a long conversation the client gave up first while the server carried on and completed. Ordinary messages keep the 30-second limit.

- **A bot whose heartbeat is switched off no longer shows an old failure as current.** The sidebar already did this; the workbench's NOTAM strip, red lamp and "completed" list now use the same rule, and a successful heartbeat really clears the previous error (it used to be ignored). Empty heartbeat responses no longer stack unanswered wake-ups.

- **`run-command` termination kills the whole process tree.** On POSIX the force-kill fallback never ran before. The 8 MB log cap now applies to non-ASCII logs too (a Chinese log reached 18 MB), and the trailing exit code / duration survive truncation.

- **The embedded browser blocks private-network targets reached from inside the page**, not only top-level navigation.

- **Following the tail of a long conversation no longer grows the render window to the whole session.**

- **The "back to bottom" button no longer sits on top of the task capsule.** Both are centered directly above the composer; when the capsule is on screen the button now floats above it, and while the capsule fades out the button waits instead of landing on it.

- **Smaller fixes.** Memory snapshot restore no longer leaves a half-written directory on failure; log rotation covers the top-level ai-http / update files; two ever-growing module-level maps are reclaimed; a late goal settlement no longer writes back into a destroyed session.

### Performance

- **Sync before each turn in a 30k-message session drops from 1.3–2.7 s to about 20 ms.** Storage that has not changed short-circuits the full message read.
- **Opening a long session reads its tail without scanning the whole prefix.**

### Removed

- **The 4000-character cap on memory notes.** Neither folder's body is injected into any prompt, so a note's length only costs the one read that opens it.

- **In-code comments.** Comments inside function bodies, logic blocks and inline positions are gone across the tracked JS/TS/CSS/HTML sources (about 1,100 files, −18k lines); comments are now allowed only above a method/function that needs one, plus tool directives and CSS section titles. An AST equivalence check confirmed that only comments were removed.

- **Tests written for designs that never landed.** Four test files and one `describe` block described on-demand paging, a turn-index rail, lazy tail restore with prefix backfill, and "layout box wakes the fill guard" — designs that were reverted or never implemented, so the suite stayed red on every run. The designs remain in `docs/design/`.

- **Six dead i18n keys from the v8 tower board** (`wbOverdue`, `wbLegendBots/Tasks/Honest`, `wbaMaterialDay/Night`).

### Released

- Prepared `@shawnstack/quickforge@2.5.1` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.5.1.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.5.1.tgz
  ```

## [2.5.0] - 2026-11-17

### Added

- **Workbench.** A full-screen working surface that turns running and recently finished sessions into a departure board: in-flight and docked sessions, a TODAY band (sessions, tokens, task runs and success rate) reading existing endpoints only, and an optional screensaver that enters after 30 minutes of inactivity and exits on any input. A second analog tower face is available, and the palette moved from amber to deep jade with warm platinum text. Pinned sessions no longer flatten the TODAY numbers.

- **Bot mode.** Bots get a sidebar list of their own (drag to reorder, rename in place, open data folder from settings), and the sidebar now follows whichever session you open instead of keeping the mode you last picked. Each bot's heartbeat template is a real file in its own directory (`.bot/heartbeat.md`) that is seeded once, never overwritten, and falls back to the built-in text if deleted; the fixed header and footer — self-evolution grant, `[报告]` convention, no-commit note — are appended by the server so a bot cannot edit them away. `heartbeat.intervalMinutes` and `heartbeat.alwaysWake` are editable in the UI, and new bots default to a 15-minute interval at `xhigh` reasoning.

- **The mascot.** Redrawn as a matte-ceramic figure with a three-layer light model (top gradient, bottom darkening, edge reflection), a breathing idle animation, and a v3 expression set driven by `useMascotActions`. It can be hidden above the composer, and it recolours itself under dark themes.

- **Self-scheduling and survival.** A session can add recurring or one-off work for itself and delete only what it created; the `quickforge-api` skill ships the bot commands for that. A context "fuel gauge" endpoint reports how much room is left, and the survival protocol tells a session when to stop starting work and write things down instead.

- **Built-in QuickForge API skill + experience library.** A shipped skill documenting this product's own HTTP API, and an experience library with a genericity axis so lessons learned in one workspace can be reused in another.

- **Accessibility: focus traps and background isolation.** `useDialogFocusTrap` was extracted and rolled out in five waves across dialogs, drawers, the workbench and its analog twin, the code-block lightbox and the mobile connect flow; the workbench roots hand the trap over to the drawer while it is open, and the drawer itself is a `region` rather than a second `dialog`. `useModalIsolation` then makes `aria-modal="true"` actually true for assistive tech: along the ancestor chain every sibling is set `inert`, refcounted at module level, with pre-existing `inert` values preserved and cleanup synchronous so focus restoration cannot race it. It covers both declarative dialogs and the two `createRoot` overlays. Twenty-five form controls and overlays gained accessible names (seventeen files, three new keys), the two menus close on Escape, and inputs use one `focus-visible` ring instead of two conventions.

- **Command log limits.** A single runaway command wrote 1.8 GB and the directory reached 7.46 GB before anyone noticed. Each command log is now capped at 8 MB — output past the cap is dropped and a truncation marker is written at close, while the preview tail window is unaffected — and the directory is cleaned at startup with a 14-day / 512 MB double gate.

- **Session loading.** Re-opening the session you are already looking at short-circuits instead of re-fetching, using the same three-condition guard as the fast-path work that preceded it.

### Changed

- **i18n coverage.** The mobile connect page and the file-open toasts now go through `t()` (42 new key pairs). An unknown key returns the key itself and warns in development instead of returning `undefined` or throwing a `TypeError`.

- **The wiki line-claim checker** now understands five declaration shapes (including backtick and link table cells) and reports resolved against unresolved coverage: claims under watch went from 160 to 401 (401 matched / 400 resolved, zero drift at HEAD), with an explicit exemption bucket for in-flight work and a `--strict` mode for CI. Several real drifts were found this way, including claims that had been silently unverifiable for months.

### Fixed

- **Late responses no longer overwrite newer state.** A family of races where a slow reply arrived after a faster one and both were applied in arrival order: archived-task history, switching between projects, proxy settings revisited, the directory picker after navigating away and back, session run status, and workbench polling could each end up displaying the older answer. Each fix constructs the out-of-order arrival in a test rather than only the happy path.

- **Body-only storage now only writes bodies.** The split plan for large sessions re-encoded and rewrote every message row instead of the changed ones; a 15,000-message session went from 260 ms to 2.4 ms per persist, and the same plan is honoured by batch writes so archiving and restoring no longer rewrite whole conversations.

- **Dollar sequences are literal text, not replacement templates.** `edit_file` passed `newText` to a string replace, so `$$`, `$&` and `$'` inside written code were silently substituted; custom commands did the same to `$ARGUMENTS`, and `t()` to runtime interpolation values. All three now pass a function, which is the only form where the replacement string is never interpreted.

- **Editors stopped losing input.** Switching tabs in the MCP editor discarded hand-written JSON, its `args`/`env` text boxes dropped intermediate keystrokes, command autosave rewrote files without their trailing newlines, pasting several MCP servers saved only the first, and unmounting or switching away from the command directory silently discarded edits.

- **Goal and scheduled-task lifecycles.** Stopping a goal in the window between "round begun" and "round dispatched" either wasted a round or left the session stuck; the same window existed in the legacy engine and in the default v2 engine. A first run whose persistence failed pinned the task as permanently running, and an idle wait that timed out left an armed chain nobody advanced — it now disarms.

- **Silent truncation removed.** A commit message over 4,000 characters was quietly shortened (now a 400 that states the real length), opening a 21st project silently evicted the oldest one (the cap is gone), and the archived-conversation list stopped at 1,000 rows regardless of `total` (it now pages by total).

- **Errors and logs mean what they say.** A missing workspace file returned 500 with an absolute path in the body instead of 404; request-level 4xx responses were logged as `ERROR`, which made the error count useless; `/api/health` no longer exposes absolute paths to LAN clients; the CLI log hint resolves the same local-date file the server writes.

- **Bot memory isolation.** A bot writing its own memory could overwrite the user's global memory: writes now land in the bot's own workspace, the UI says so, and the read direction was fixed too so a bot can load what it wrote.

- **Things read back correctly.** Plugin skill tags written as YAML dash lists, `description` block scalars that start with an indicator, and custom commands' second private frontmatter copy all used to read as empty; pasting more than one MCP server in JSON view now saves all of them; changing one built-in agent's thinking level no longer clears other agents' overrides; saving the skill picker no longer disables skills that happened not to be loaded at that moment.

- **Smaller fixes.** A heartbeat wake no longer looks like a user message; "X minutes ago" for a bot now uses the session's last activity instead of the last completed heartbeat; `/clear` keeps the conversation title; a malformed share link no longer turns the whole app into an error page; the delete-all confirmation states the real scope after filtering; `read_file` and `read_skill_resource` no longer produce `NaN` offsets and empty pages; a lease release without a `clientId` no longer demotes the window that is writing; hook events no longer spawn one process per event in parallel; the PWA no longer serves a stale build behind the Service Worker.

### Removed

- Heartbeat `wakeCount` / `idleCount` are gone. Counting how many times a bot woke said nothing useful; the interval and the reason are what actually explain a schedule.

### Released

- Prepared `@shawnstack/quickforge@2.5.0` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.5.0.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.5.0.tgz
  ```

## [2.4.2] - 2026-11-09

### Fixed

- Context usage no longer reads as "already full" right after compaction. The indicator only values provider-reported usage, so history that was folded into a summary is not measured a second time by a local estimate. Without a reported number the state is `unavailable`: the UI keeps showing the last reported value marked as stale instead of guessing, and auto-compaction never triggers from a local estimate alone.

- A second compaction in the middle of a run now actually reaches the model. `summaryIndexInMessages()` is shared by `buildAutoCompactLoopMessages()` and `minimumProviderUsageIndex()`, so when the current summary lives only in the session state the stale summary inside the run's message copy is ignored; `compactionSnapshotShift()` returns 0 for arrays that already contain the current summary. Previously the model kept receiving the old summary, the context never shrank, and the session compacted again on every request.

### Changed

- The context-usage ring now computes percentage and colour in the frontend against the current model's context window (`inputTokens / contextWindow`) instead of trusting `percent` / `color` in the payload. A value carried over after a model switch is scaled to the new window instead of keeping the old window's ratio, and the source is decided in one place: `provider` only when a number was actually reported, `unavailable` otherwise.

- The context-usage hover detail is split into "provider-reported baseline" plus trailing messages (their sum equals the headline number) and a separate local-estimate breakdown, so the rows add up; the meta line reports only freshness and counting scope.

### Removed

- The context-usage payload was trimmed to what is actually read. `server/context-usage.mjs` now returns only `inputTokens`, `inputTokenSource`, `contextWindow`, `percent` and a `breakdown` of `systemPromptTokens` / `messagesTokens` / `toolsTokens` / `skillsTokens` / `mcpTokens` / `providerUsageTokens` / `trailingTokens`. The write-only `totalTokens`, `estimatedInputTokens`, `knownInputTokens`, `providerContextTokens`, `breakdown.lastUsageIndex` and `breakdown.localEstimatedContextTokens` are gone, along with the matching fields in `src/lib/server-agent-types.ts`, `chat-utils.ts` and `context-usage.ts` types.

- Two dead i18n keys (`contextUsageServerCalculated`, `contextUsageSourceServerShort`) were deleted, and `contextUsageSourceUnavailable` was renamed to `contextUsageStaleShort` now that the meta line only reports staleness.

### Released

- Prepared `@shawnstack/quickforge@2.4.2` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.4.2.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.4.2.tgz
  ```

## [2.4.1] - 2026-11-06

### Added

- Subagents can read working memory and the experience library. `list_memory_notes` and `read_memory_note` joined the tool whitelist and the five capability policies (including `code-edit`, since reading a note and editing code are separate concerns), and both `safeReadTools` and the `/plan` read-only whitelist pass them through, so an unattended run no longer stops for approval and plan mode no longer rejects them. `listAvailableAgentTools` merges `memoryNoteTools`, so custom profiles can tick them. `composeSubagentSystemPrompt` adds a "open only the notes the index points at" constraint, and `explore` is told a note is not repository evidence. Writing and moving notes stay out of the whitelist on purpose: subagents are short-lived and run in parallel, so curating memory belongs to the parent session.

### Fixed

- A queued message is no longer silently dropped when sending it fails. `ServerAgent.prompt` / `steer` now return `Promise<boolean>` (true = the server accepted with 2xx, false = destroyed / no write lease / already streaming / HTTP error) instead of resolving before the request finished, and `DeferredSessionAgent` forwards the real agent's verdict. The queue drainer, the panel's `submitQueuedPrompt` and the jump button's `submitJump` delete an entry only when it was accepted; otherwise they `restoreHead` and pause persistence. "The turn is still running" is told apart from a failure and only keeps the entry. The panel also gained a `hydrated` flag, so an in-memory empty queue can no longer overwrite a stored queue when the panel is destroyed before the double-rAF hydrate runs.

- Rolling back several summaries left the compaction point pointing at a deleted summary. `syncCompactionIndex` now takes a `summaryMessage` argument, and `rollbackSessionMessages` / `continueSession` pass the surviving summary, so the next compaction no longer treats the deleted summary as `previousSummary` and writes the rolled-back content back into a fresh summary.

- `/summary` sessions and forked sessions no longer report inflated context usage. `minimumProviderUsageIndex` is bounded by the summary inside the message list, and the new `compactionCutoffMs` / `withoutStaleProviderUsage` hide provider usage that was produced before the compaction point but kept verbatim in the tail; the displayed number and the threshold check share the same estimate.

- The title of a forked compaction session is no longer the compaction prompt. `generateTitle` skips `isCompactionMessage` and falls back to `[fork] New chat` when the summary is all that is left.

### Released

- Prepared `@shawnstack/quickforge@2.4.1` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.4.1.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.4.1.tgz
  ```

## [2.4.0] - 2026-11-05

### Added

- The desktop app can drive a real browser from chat: Electron's main process hosts a `WebContentsView`, owns the single CDP connection to it, and runs a StreamableHTTP MCP server in-process, so the agent gets `navigate` / `snapshot` / `click` / `type` / `press_key` / `scroll` / `wait_for` / `screenshot` / `evaluate` against a page the user can see. Pages run in their own session partition, local and private addresses are refused by the navigation policy, and the read-only tools carry MCP annotations so they do not need approval on every step.

- Memory became three explicit layers instead of one dreaming note file: `MEMORY.md` for durable preferences (still injected whole into the system prompt), a shared working-memory note directory at `~/.quickforge/working-memory/`, and a global experience library at `~/.quickforge/experiences/`. Notes are read and written through four new tools — `list_memory_notes`, `read_memory_note`, `write_memory_note`, `move_memory_note` — whose paths are pinned to those two directories. There is deliberately no delete: a retired note moves into `_archive/`. The experience index is regenerated by scanning the directory and injected into the system prompt as a pointer only (the model decides whether to read a body), which is why the old `recall_experience` tool is gone.

- Dreaming is now a curator pass that starts one agent per session and walks sessions serially, instead of one call rewriting a bullet list. A single failing session no longer aborts the run, the 45-minute budget stops at a session boundary, and the whole working-memory + experiences pair is snapshotted before the run (the last 10 snapshots are kept) so a bad pass can be rolled back wholesale. The settings page gained an experience-library tab (list, `★` marker for entries tagged as candidate skills, generated index preview) plus a per-session run report and a "roll back these two directories" action.

- Settings → Working memory shows the notes themselves: 20 per page, newest first, each row a note name plus mtime plus an "open" button, with paging. "Open" reveals the file in the system file manager on the server machine (the path is always assembled server-side from a validated note name, the client can only send a name), and both memory pages gained an "open folder" action that creates the directory first if it does not exist yet. Backed by `GET /api/working-memory/notes`, `POST /api/working-memory/notes/open`, `POST /api/working-memory/open-folder`, `POST /api/dreaming/experiences/open` and `POST /api/dreaming/experiences/open-folder`.

### Changed

- `manage_global_memory` is write-only. The file is already injected in full as `<global_user_memory>`, so a read action only burned a turn; the `action` parameter is gone, `markdown` is required, and the implementation renamed to `writeGlobalMemory`. The frontend renderer keeps its read branch on purpose: historical sessions contain results with `action: 'read'` and those cards must still render.

- The experience index lives inside every system prompt, so it was capped at 80 lines — too few once the library grew past a few dozen notes, where older entries silently fell out of the index the model can see. The cap is now 200 lines (`MAX_EXPERIENCE_INDEX_LINES`), with the character guard raised from 8000 to 20000 to match at the same ~100 characters per line. The line cap alone would not have been enough: at 8000 characters the index was truncated around 80 entries anyway, mid-line. Entries beyond 200 still drop out of the index while staying on disk, and the footer line names how many are missing.

- Context compaction no longer asks for approval. It deletes nothing — the full transcript stays in `messages` and on screen, only the copy sent to the model shrinks — so treating it as an approval asked the user to bless a decision they cannot evaluate, and could park an answer for up to five minutes. `COMPACTION_NOTICE_PHASES` keeps only `summarizing`, the threshold leads straight into summarizing, and the whole chain is deleted: `AUTO_COMPACT_DECISION`, `normalizeDecision`, `confirmAutoCompact`, `pendingAutoCompactApprovals`, `createAutoCompactApprovalPromise`, the approve/reject routes, `lastAutoCompactAt` / `lastAutoCompactRejected`, the settings `requireConfirmation` switch (a switch that does nothing is worse than none; stored legacy values are dropped silently by the normalizer), and the `ContextCompactionDecisionRow` component with its six-step prop chain. The notice row is not separately cancellable either — stopping means stopping the run.

- Settings → User memory no longer contains a "dreaming memory" block (summary line plus jump button) or the `/api/dreaming` request that fed it, and `memoryExperiencesNote` drops its pointer to that page.

- Goal v2 accepts exactly one completion path: `update_goal` with `complete`. `goal_report` could never succeed there — v2 has no planning turn, so `action: 'plan'` was rejected by the `run.kind` guard while `goal.plan` stayed empty and progress/complete were refused on that basis; its two-phase completion intent was written and never read, so a model reporting completion got an error, the turn ended normally, and the driver queued another round. `goal_report` is legacy-only again, goal tools are assembled by `appendGoalTools` after session registration (so the resolver cannot fall back to legacy and leak v1 tools into a restored v2 session), and v2's report tool, `requestComplete` / `reportPlan` / `reportProgress` and the plan/evidence writers are removed.

### Fixed

- Rolling back the first user message no longer throws you back to the "new chat" page. `performRollback` used to branch on `shouldSaveSession` and, in the failing branch, delete the session, create a new one and re-attach with `?session=` rewritten; combined with the `App.tsx` effect that switches to the project session as soon as the chat looks empty, the task-scoped chat was bounced while the project-scoped one was not. Rollback is now one path for both scopes — truncate, optionally restore the draft, refresh the panel — and `showNewChatEmptyState` additionally requires `!currentSessionId`, so an emptied session is never mistaken for the welcome screen.

- A send right after a rollback no longer sits on a grey send arrow while the answer streams in. The rollback broadcast's `agent_end` for the *previous* run was still on the ordered stream; it arrived after the new send and `refreshStateFromServer().finally()` wrote `isStreaming = false` unconditionally, with no second confirmation. The 16 write sites for `isStreaming` are collapsed into one channel (`applyServerStreaming`) plus four locally-confirmable entries (optimistic `prompt` / `continue`, `reset`, 404, `abort`), and a new `pendingPrompt` flag marks a run the server has not confirmed yet — while it is set, any "end" belongs to the previous run and the whole frame is dropped instead of forwarded. Server-side behaviour is unchanged.

- A dead CDP session in the embedded browser now invalidates the whole view and rebuilds it fresh on the next call, with a readiness gate and a timeout-breaker retry, which fixes the runs of consecutive `Page.enable` timeouts that left the panel unusable until restart.

- `desktop/nsis-patch/apply.mjs` is a patch table now, and `installSection.nsh` writes the uninstall icon with `File /nonfatal`, so a briefly locked icon no longer aborts an upgrade.

- `bin/quickforge.mjs` regained its executable bit (`100644` → `100755`).

### Removed

- The retired dreaming stack: `recall_experience` (tool, renderer, i18n strings), `server/dreaming/notes.mjs`, `server/dreaming/recall.mjs`, the `prune*` dreaming settings, the `/api/dreaming/notes*` routes and the `DREAMING.md` file they maintained.

- Session message snapshots in IndexedDB. Opening a session now goes through `/view` and `/restore` only, so `src/lib/session-message-cache.ts` and its tests are gone.

- 32 HTML design mockups under `docs/design/`. They were temporary proposals or before/after drafts that never track the shipped implementation (one of them already disagreed with the final design in six places), so only the text contract `docs/design/per-compaction-records.zh-CN.md` remains; the five references pointing at the deleted files were cleaned up rather than left as dead links.

### Released

- Prepared `@shawnstack/quickforge@2.4.0` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.4.0.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.4.0.tgz
  ```

## [2.3.7] - 2026-11-02

### Fixed

- Desktop and CLI no longer hand the package directory to a child process as its `cwd`. A packaged desktop install keeps `server/` inside `app.asar`, and libuv cannot `chdir` into an archive path, so the fork failed at startup with `spawn …\QuickForge.exe ENOENT` (the message names the executable, which looks like a missing binary). `projectRoot` now only locates resources: forked servers inherit the caller's real working directory (CLI/SDK) and the desktop app passes `app.getPath('home')`. The restart/update supervisor does the same, so an update-restart cannot land on the same failure.

- The first message typed into a fresh "New chat" (the `+` next to "Tasks") no longer jumps back to the welcome screen and swallows the text. When a `DeferredSessionAgent` promotes to a real session, `createAgent` now loads the optimistic messages the user can already see into the real agent (`handoffMessages`) before it is attached to the view, so the agent never paints a frame with zero messages; the following `prompt(message, { messageAlreadyInState: true })` reuses that message instead of appending it a second time. That empty frame used to read as a brand-new empty chat by the "default project takes over" rule, which replaced the session in progress and never sent the prompt.

### Released

- Prepared `@shawnstack/quickforge@2.3.7` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.3.7.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.3.7.tgz
  ```

## [2.3.6] - 2026-11-02

### Added

- Every context compaction now keeps its own record: `contextCompaction.history` is append-only with no entry cap (`MAX_CONTEXT_COMPACTION_HISTORY` is gone), so the 21st compaction and beyond no longer drop the oldest record. Each record still carries that pass's summary, usage and position, so a record survives even if its summary message is rolled back out of the timeline. The UI is untouched; `body_json` grows linearly with the number of compactions, which is the accepted cost.

- Automatic in-place upgrade for pre-baseline SQLite databases: a database still on the retired v1..v18 chain is caught up by the frozen `server/sqlite/legacy-migrations.mjs` chain, compat-era tables and the retired `sessions.harness` column are dropped, and the file is stamped as baseline v19 in one immediate transaction. Before writing, `initializeSqliteStorage` takes a consistent `VACUUM INTO` snapshot next to the database (`<db>.pre-v19-from-v<old>-<timestamp>.bak`); afterwards it runs one `VACUUM` so `auto_vacuum=INCREMENTAL` takes effect and dropped-object pages are reclaimed. Inconsistent `schema_migrations` metadata still fails closed without touching data.

### Changed

- Context compaction now anchors the timeline divider at the moment compaction actually ran instead of hoisting it above the current user turn. `compactSessionInPlace` cuts at the end of the message array at that instant: everything so far (including the in-flight turn's user request and the tool calls that already ran) is folded into the summary, and messages produced afterwards line up below the divider — the same position logic as a queued message being consumed at the array tail. The current user request is carried by the summary (the compaction prompt already requires preserving the final goal and current task state); right after compaction the divider is the last row with nothing under it until the next streamed message appears, which is an accepted transient. The in-run snapshot index mismatch is fixed too: `compactionSnapshotShift()` / `compactedUpToIn()` translate `compactedUpToIndex` back into the pi-agent-core loop snapshot's coordinate space, so the first message produced after compaction is no longer dropped from the model context for the rest of the run.

- The `keepRecentTurns` auto-compact setting is removed (the kept-tail concept contradicts a divider anchored at the compaction point): the settings row, its i18n strings (including the orphaned `autoCompactApprovalRisk`), the notice/approval event fields, the persistence projection and the frontend type fields are gone; stored legacy values are dropped by the normalizer. The approval preview copy now states the conversation so far (including the current turn) is summarized. `resolveAutoCompactTailStart`, `AUTO_COMPACT_MIN_TAIL_USER_TURNS`, `tailStartForRecentTurns` and `DEFAULT_MAX_TAIL_CHARS` are deleted.

- The stop button on a running `run_command` tool row is now vertically centered with the summary line: `.quickforge-tool-header` uses `align-items: center` instead of `flex-start` plus a hard-coded `margin-top: 0.0625rem` on `.quickforge-tool-actions`. The old pair placed the 20px button about 2px above the centre of the 26px summary row and drifted with the message font size; centering now derives from the real row height (measured delta 1.88px before, 0.01px after). No-button tool rows are unaffected, and a regression assertion pins the alignment.

- The right workspace inspector no longer remembers its open state per session: the recorded "opener" runtime scope (`workspaceInspectorOpenScopeId`) is cleared in the same render where the runtime scope changes (React's render-time state adjustment pattern, keeping `react-hooks/set-state-in-effect` satisfied), so switching back to a session whose panel was previously expanded no longer re-opens it. Every session switch starts collapsed; manual opens (PanelRight toggle, workspace requests, Inspector open/close) and the live `present_files` auto-preview are unchanged, and the per-session tab list persistence is untouched.

- Application-wide state moved into ten Zustand stores under `src/stores/` (`zustand@^5` sits in `devDependencies` next to `react`, because the bundled frontend has no runtime dependency list of its own). Every `src/hooks/use*` accessor stays as a thin compatibility layer: same return shape, per-field selectors, so `App.tsx` and every injected consumer are untouched. Stores hold only serialisable state — agent instances, refs, LRUs and in-flight dedupe stay in their hooks, and side effects stay in the hooks too. `ChatSidebar` drops 14 UI/ordering props (it reads both stores directly and dispatches `onToggleSidebar` by variant) and `ConversationHeader`/`useMobileSidebar` lose theirs as well. The three `window` CustomEvent bridges (open settings tab, preview artifact, open session from settings) became payload+nonce request signals in the UI store that clear themselves once handled. Two behaviours differ by construction: store singletons survive a StrictMode remount in dev, and a persisted domain's first load no longer writes its defaults back.

- Message delivery is rebuilt around a message log with per-connection cursors, fixing sessions that showed different content on desktop and phone (typically only the last 200 messages on the lagging client). `server/message-log.mjs` owns `logVersion` (bumped only when messages actually change), the tail-window projection, a per-connection `createConnectionProjector()` and rollback/truncation detection; `server/event-log.mjs` adds a global `seq` with a 1000-entry ring that never holds streaming frames. Every SSE frame carries `id:`, `Last-Event-ID` replays the gap, and a still-missing range sends `resync` instead of guessing. `/state`, `/restore`, `/view` and the initial session frame all speak "tail window + messagesAfter + logVersion", and `/messages?from=<seq>` returns `logVersion`/`total`. The session-level `deliveredMessageCount` is gone — one value per session shared by every client was the reason a late joiner started from someone else's progress. The client collapses to one write path: `src/lib/message-log.ts` applies ops (`snapshot`/`append`/`replace`/`update`) and reports `gap` when a seq is missing, `ServerAgent.applyLog` is the only writer with `messageBaseSeq`/`messageLogVersion`, `mergeIncrementalMessages`/`mergeWindowedMessages` and the three "local length == server index" checks are deleted, and `hydrateFullHistory` becomes idempotent next to a new `ensureFullHistory` that retries at [0, 1s, 3s, 8s, 20s] from the first frame, `visibilitychange` and `online`.

- The streaming path writes one frame and caches only finalised content: the SSE boundary drops `assistantMessageEvent.partial` (the in-process event keeps it), and the client's Markdown, tex-preprocessing and highlight caches accept only `message_end` output. `AssistantMessage` takes `finalized` from its own `isStreaming` instead of the surface-wide flag, so a historical trace row no longer re-parses on every frame.

- First paint no longer pulls `pi-ai` or xterm: `custom-model-selector` compares models locally, three browser agent classes lose the unconsumed `streamSimple` property, `TerminalDock` loads lazily inside the inspector, and the build emits `.br`/`.gz` siblings that the static route negotiates by `Accept-Encoding`. The initial payload drops from 3.6 MB to 2.1 MB raw (0.53 MB gzip) and the preload mentions neither.

- The render window is bounded: the controller targets 12 turns / 160k characters, `loadMore` evicts the newest turns over budget, `loadNewer` evicts the oldest and compensates through the scroll anchor, and the data layer still holds everything. IndexedDB snapshots move to schema 2 — the tail 200 messages plus `windowOffset` and the server's total — under a 64 MB budget, and the upgrade rewrites existing entries.

- Outbound messages carry references instead of attachment payloads: `content` and `extractedText` are replaced by a ≤128 KB preview plus `assetUrl`, served by new session and share attachment endpoints (raw and JSON) that hit a hot-session lookup first and fall back to the stored record. The client renders 160 px blob thumbnails on demand, resolves the full payload only in the overlay, and re-parses attachments when a rollback draft or a fork uploads them again. Storage and the model request path are unchanged.

- `ask_user` is serialised per session while staying a blocking tool: a second question queues behind the first, registers and emits `ask_user_required` only after the first resolves, and its 30-minute timeout starts when it becomes visible rather than when it queues. Beyond `ASK_QUEUE_MAX_WAITING` (3) waiting questions the model gets a `details.skipReason: 'busy'` text result instead of a registration. While a question is pending the composer belongs to the card: the message queue's capture handler hands typed text to the ask card (free-form supplement on the question step, exact option-label matching when `allowCustom` is false, card-level supplement on the receipt step), the placeholder switches to `askUserComposerPlaceholder`, and the queued-message "send now" button uses the same channel instead of steering (which only fires at a turn boundary an `ask_user` round never reaches). Pending asks are process memory: a restart drops them without a ghost card or an automatic answer, leaving a `called` tool row in history.

- Keyboard accessibility pass: 19 controls that set `outline-none` with no replacement now show a focus ring — 11 form controls on the agent-profiles page use the same `focus-visible:border-ring ring-2 ring-ring` pair as `ui/input.tsx`, three inputs hand the ring to their container via `focus-within`, the git commit message box uses `ring-inset` so the ring stays inside the dialog, and three stylesheet-edited inputs gain `:focus-within`/`:focus-visible` rules. `tests/frontend/focus-ring-invariant.test.ts` scans every `.tsx` through a TS AST and fails when an `outline-none` element has no replacement and is not registered as a container exemption, with a second case keeping that list from going stale. Mouse focus is unchanged.

- Core inputs and two dialogs have accessible names: the composer carries `aria-label` (new `composerInputLabel` in en/zh) instead of relying on its placeholder, and the prompt dialog and git graph dialog get `role="dialog"` with `aria-labelledby`/`aria-describedby`. `aria-modal` is deliberately left to the shared focus trap, because neither dialog traps focus yet. `App.tsx` also stops maintaining two hand-written `<ChatSidebar>` prop lists — 69 and 68 entries, 52 identical — behind one `sidebarCommonProps` object, keeping only the entry callbacks per mount point (the mobile drawer wraps `closeMobileSidebar`); both mounts still receive the same prop name sets.

- Rendering cost per frame is bounded: streaming Markdown freezes already-closed blocks and reuses their element trees (200 blocks / 4 MB), `tool_execution_update` decorates only the streaming surface while structural events still run a full pass, the server merges it into the same 50 ms window as `message_update`, artifact cards compute their signature before building DOM, and `ContentCache` gained a single-slot fast path plus byte budgets (Markdown 8 MB, highlight 12 MB, KaTeX 4 MB, math 4 MB, Mermaid 8 MB). `MessageList` memoises its items, keys and committed rows by array identity, SSE frames share one `JSON.stringify` result per frame object, and turn navigation keeps its measurement cache across decoration passes.

- Layout-thrashing and compositing cleanups: the scroll-to-bottom button measures through a `ResizeObserver` cache instead of reading `scrollHeight` on every setup, the tool console reads `scrollWidth`/`clientWidth`/`scrollLeft` before writing `scrollTop` and skips no-op attribute writes, message-queue dragging reads sibling rects inside its existing rAF tick, the inspector drops the static `will-change: width, opacity, transform` (width is not compositable, so it only pinned a layer), the user bubble's `transition: all` narrows to the colours and shadow it actually animates, and the context-usage tooltip folds its scroll/resize repositioning into one frame.

- Streaming chunking no longer falls back to full parses for fenced code (the self-contained check ignores fences when looking for HTML starts or math delimiters), `tool_execution_update` is out of the pinned-summary revision events (it arrives at ~20 fps and only appends `toolResult`), turn navigation caches its turn projection by message-array identity, `ChatSidebar`'s `onLoadSession` is a `useCallback` again so its memo holds, and `ChatSurface.readWindow`'s last-user-turn scan is cached by array identity.

### Removed

- The legacy context-compaction migration (`ensureCompactionMessage`): sessions whose summary only exists in `contextCompaction.summaryMessage` are no longer back-filled into `messages` on restore/sync, and the `compaction_migration` `messages_replaced` broadcast is gone with it. Every compaction since the message-based scheme writes its summary message itself, so only pre-scheme sessions are affected; they keep working through the read-only virtual prepend in `buildAutoCompactLoopMessages`. Removing it also drops the branch that rewrote every stored `history` position to a single `insertAt`.

- The storage backward-compatibility layer: JSON→SQLite cutover and the per-domain phase state machines are gone from all four storage domains. `share-cutover.mjs`, `lan-access-cutover.mjs`, `scheduled-runs-cutover.mjs`, `share-json-file.mjs`, `lan-access-json-file.mjs`, `downgrade-share-v1.mjs` and `downgrade-lan-access-v1.mjs` are deleted; `*-service.mjs` now only holds the repository accessor and injection, `*-store.mjs` has a single SQLite path, `*-backup.mjs` no longer emits a `phase` field, and the repositories no longer enqueue a JSON mirror queue or update `*_storage_state` counters. Maintenance locks keep their tables through the new `share-maintenance.mjs` / `lan-access-maintenance.mjs` / `scheduled-runs-maintenance.mjs`, and the only maintenance tools left are `export-*-v1.mjs` (export to JSON as the escape hatch).
- The startup migration window and its progress page: `server/startup-state.mjs` only has `starting`/`ready`/`failed` (`migrating`, the domain job projection and every whitelisted API except `/api/health` are gone), `GET /api/migration-status` is deleted, and the frontend drops `src/lib/migration-status.ts` and the migration progress view. The startup window shows only the splash; failure details come straight from `/api/health`'s `startupError`.
- The migration chain is folded into a single baseline: `server/sqlite/migrations.mjs` holds one migration (`version 19`, `name: 'baseline'`) that creates 15 tables and 13 indexes. Compat-era objects (`session_states`, `session_index`, the JSON mirror queues, `*_storage_state`, `scheduled_runs_state` and every `*_v10_backup` table) no longer exist, and a database with `user_version` below 19 is upgraded automatically on startup (see Added) instead of being refused. New migrations stay append-only: continuous versions, applied in one immediate transaction together with their `schema_migrations` row and `PRAGMA user_version` bump.

### Fixed

- Rolling a conversation back no longer shows a different history than the turn that was clicked. Two independent defects were fixed at the source instead of patching the symptom. (1) Decorated action buttons (rollback / retry / fork / copy) froze the row's message index into their click closures when they were built, but a decoration pass reuses the existing action group, so any later window shift (paging older turns in, rollback re-slicing, compaction) left a stale index — the rollback then truncated at another message. They now read the row's live `data-message-index` (the index `MessageList` writes on every commit for scroll anchoring) at click time, falling back to the decorated value only when the attribute is absent, and message bodies are read through a new host-provided `ChatSurface.getMessageAt(fullIndex)` resolver instead of subtracting a frozen `messageIndexOffset`. (2) `performRollback` assigned the rollback response straight into `state.messages`, bypassing `applyLog`. The response carries the truncated **full** history while the same-call SSE `messages_replaced` frame only carries a tail window, so when the local buffer was still a window (`messageBaseSeq > 0`) the array and its base offset diverged and every later index mapping — including where the next streamed message landed — was off by that window. `ServerAgent.rollback()` now adopts the payload itself as a full-coordinate snapshot (`baseSeq` reset to 0) and broadcasts `message_metadata_updated`, so the HTTP response and the SSE frame converge regardless of arrival order. `setCurrentAgentMessages` is deleted, which means no code outside `ServerAgent.applyLog` can write the message array any more; the retry path's optimistic trim goes through the new `trimTrailingMessages(n)` (prefix truncation, offset preserved, still not broadcast).

- Editing the first message of a conversation and resending it no longer jumps to a blank new chat. `performRollback` used to treat the "nothing left after truncation" case as a reason to delete the session and create a fresh agent, and `attachTaskToView` then rewrote `?session=` — so the view moved to the new conversation and the resent text landed there too. The in-place edit-and-resend path (`rollbackForResend`) now always stays in the current session; deleting the emptied session and recreating one is kept only for the plain rollback that restores the draft. New tests/frontend/edit-first-message-resend-keeps-session.test.ts pins both behaviours.

- The context-compaction divider is a real message now: `compactSessionInPlace` inserts the summary as a `role:'user'` message carrying `details.quickforgeCompaction` at the summarized range's right edge, and `MessageList` renders that message with the existing divider markup (line + pill + collapsed summary). Position is the message index, so the kept turns and every tool call produced afterwards always render below the line. `buildAutoCompactLoopMessages` slices from the last compaction message, rollback/retry keep or drop compaction by whether that message survived the truncation, and a session whose summary exists only in `contextCompaction.summaryMessage` is left unmigrated (the read-only virtual prepend still feeds the model). `resolveCompactionMarkers`, `locateAfterCompaction`, `anchorIndex` and `shiftCompactionToLocal` are deleted, and the summary row that had briefly been rendered below the line is gone again.

- Paging up no longer bounces to the bottom and paging down no longer jumps to the end. The window ceiling (12 turns / 160k characters) is a target rather than a hard limit: the surface reports the visible message range before paging, trimming drops only whole turns outside the viewport, and going over budget is allowed when the viewport itself fills it. `loadMore`/`loadNewer` record the evicted range so `restoreEviction()` can undo a trim, and the new `src/components/chat/scroll-owner.ts` is the only writer of `scrollTop`: anchors resolve by absolute `data-message-index` (a row that is gone is `blocked`, never a fallback to an ordinal or a previous `scrollTop`) and the tail intent applies only while `coversTail()`. All four paging and jump paths run through `runWindowTransaction`, and character accounting is a per-message `WeakMap` plus a per-turn sum.

- Copying a message no longer copies someone else's text or nothing at all. The decorator stored the absolute conversation index on each row, but the copy handler read it out of `getMessages()`, which returns the current window — so with a non-zero window start the index landed on another message, and hitting an assistant/toolResult row produced an empty draft and a silent no-op. `messageAtFullIndex()` subtracts `messageIndexOffset` (out of range returns `undefined`), the copy handler uses it, and an empty read falls back to the rendered snapshot. Rollback, retry and fork still use the absolute index.

- The remove button on a pasted-text attachment tile works again: `decorateComposerTextAttachmentTile` installed a capture-phase click hijack ("open in file manager") that called `stopPropagation()`, which swallowed the `.qf-attachment-tile-remove` click because the tile sits outside the React root. The handler lets a `closest('.qf-attachment-tile-remove')` target through; the tile body and every other attachment type behave as before.

- Choosing a model in the mobile/drawer selector moves the check mark immediately: `selectModel` rewrote only `aria-checked` and the long-dead `.quickforge-model-menu-item-suffix`, while the icon renders in `.quickforge-model-menu-item-check-slot` and the drawer stays open, so the tick appeared only after reopening the sheet. `selectModel` rewrites the slot now, and the "drop clicks for 300 ms after scrolling" guard became `isTapGesture` (pointerdown displacement plus a 150 ms scroll window), so tapping right after a scroll works the first time. The desktop menu is unchanged.

- Expanding a tool card no longer shifts the whole column sideways: the main scroller (`.qf-scroll-container`, `overflow-y: auto`) with a centred content column lost exactly one 8 px classic scrollbar of `clientWidth` as soon as content crossed one screen (measured 990 → 980 px, column x 128.43 → 123.34), which read as "the column jumps when tools expand". It now sets `scrollbar-gutter: stable both-edges`, holding `clientWidth` at 970 px and the column at 128.43 px whether or not the scrollbar is present — the same position as with no scrollbar at all; `stable` alone would have turned the jump into a permanent 5 px offset.

### Released

- Prepared `@shawnstack/quickforge@2.3.6` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.3.6.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.3.6.tgz
  ```

## [2.3.5] - 2026-10-29

### Added

- Dreaming (background memory consolidation): a daily run reads a window of recent sessions and rewrites `~/.quickforge/DREAMING.md` wholesale as one bullet list (`- [kind] text`, ≤300 characters per line, ≤60 lines, ≤3800 bytes, truncated from the tail and counted as `dropped`). Notes are injected into every system prompt as their own `<dreaming_memory>` block next to `<global_user_memory>`, `recall_experience` filters them by substring and `[kind]`, and every run is recorded with a line diff (`added`/`removed`/`dropped`), an optional full snapshot for rollback, and a churn warning when more than 80% of a list of at least five notes changed. A reply that contains no bullet at all fails the run and writes nothing, while a genuinely empty reply is allowed to clear the list.
- Dreaming settings page with an overview (status, next/last run, notes in effect), a notes tab (recall counts, delete a single note, run history) and settings (model, execution time, memory language, sensitive content), plus a per-run detail view that renders the diff in groups alongside the model's raw reply and a restore action.
- Dreaming pruning is user-configurable: `pruneMinNotes` (1–500), `pruneUnusedDays` (1–3650), `pruneMaxRecalls` (0–1000) and `pruneStaleNotes` sit under an "advanced" disclosure. With the switch off, stale notes are only offered to the model as `## Never recalled` candidates; with it on, notes older than N days and recalled at most M times are removed from the file before the model runs, recorded as `operations.pruned` and shown as their own diff group. Hand-written notes without a usage row are never auto-deleted, a failed stats read degrades to "nothing is stale", and a failed write leaves the list untouched.
- Plugin UI extension (plugin API v2): manifests can declare `contributes.ui` with slots, restricted node trees (13 whitelisted types, `$slot`/`$state` references, depth/count/size limits, unknown types dropped rather than thrown), declarative actions whose `ui:*` permission is derived from the declared slots, `getSlots` runtime overrides with a 2 s timeout, key/value storage per plugin (64 KB total, 8 KB per value) and iframe panels served from a whitelisted assets route (`sandbox="allow-scripts"` without `allow-same-origin`, `no-referrer`, iframe-src pinned by test, CSP `sandbox` on HTML). Plugins can insert UI, never rewrite it: no overrides, no CSS injection, no host React.
- Built-in `plugin-creator` skill (manifest, ui-slots and examples references plus scaffold and validate scripts) and a disabled `hello-ui` example plugin covering both a DSL slot and a sandboxed panel.
- Message rendering is windowed by default: a long session mounts three turns per window and pages in both directions (`loadMore` above, `loadNewer` below). The window only grows — `endOrdinal` moves forward — so the row being read stays in the DOM and the scroll anchor always resolves instead of snapping to the end.
- Every context compaction now leaves its own marker: `contextCompaction.history[]` keeps up to 20 entries with the exact `occurredAtIndex`, source message count, usage before and threshold. Markers outside the rendered window are clamped to the nearest row instead of disappearing, and older markers are labelled as merged into a later summary.
- Rolling a turn back is in-place editing: the message becomes an editor, the messages that would be removed fade out behind a divider, and sending truncates and resends in one step without a confirmation dialog.
- `recall_experience` results render as a dedicated tool card (matched notes, kind tags, counts) instead of raw JSON.

### Changed

- `MEMORY.md` (hand-written) and `DREAMING.md` (Dreaming-owned) are two independent files, each injected as its own prompt block. The `<!-- dreaming:auto:begin/end -->` marker section, the read-merge-write path and the class of bugs that came with it are gone; saving `MEMORY.md` can no longer touch Dreaming's notes.
- The structured memory experiment was removed rather than grown: the `memories`, `memories_fts`, `memory_events` and `memory_embeddings` tables (migration v17 drops them, old rows are not migrated), the embedding client and vector store, fingerprints, confidence/strength decay, the 30-day half-life, `memory_events` auditing, FTS5 bm25 plus RRF fusion and the embeddings backfill route. Recall is substring filtering over a list short enough to be injected whole.
- Automatic compaction lost its non-structural gates: the 1600-character minimum source, the 30-second minimum interval and the 10-minute suppression after a rejection are gone from both the server and the settings normaliser. What remains is structural — at least two compressible messages and new content since the last compaction. Declining a compaction now only skips that one attempt, and `/summary` no longer silently does nothing on short sessions.
- Settings navigation follows shadcn conventions: `h-8 rounded-md px-2 text-sm` menu rows, a `--sidebar-accent` selection without a shadow, `text-xs` group titles, and segmented in-page switches instead of a second underline tab row.
- Local tool cards are two layers now: a header holding `<details><summary>` and the stop button, and a full-width panel outside `details`. The stop button follows the summary inline and stays there while the panel is open, instead of being pushed to the far right of the row.
- Dreaming model options no longer repeat the provider when the model name already contains it, and models with a null ref are not listed (their empty value collided with the "follow the conversation model" option).
- The composer task list is expanded by default, and a running round now shows a "working on" line above the list instead of a single `2/5` summary that only appeared after a click. Per-status counts are deliberately not rendered: every row already carries its own status, so a separate tally (including the useless "0 pending / 0 in progress") was only noise.
- A fully completed task list no longer auto-collapses. It stays expanded so the finish is readable, and leaves the composer as soon as the agent is idle, after one exit fade. Retirement keys off `isStreaming === false` rather than the one-shot `agent_end` event, so a finished list is also gone after a reload, a session switch or a resume — not just in the session where the round ended. The `todo_write` results themselves stay in the conversation, so the per-call history card still shows the final list. Any round with unfinished items keeps the capsule.
- The three todo states now share one definition (`src/lib/todo-status.ts` / `todo-status-icon.tsx`) across the composer capsule, the pinned summary task section, and the `todo_write` history card. The pinned summary previously used `CheckCircle2`/`Clock3` with an `amber-600` "in progress" colour that appeared nowhere else in the todo surfaces.
- Todo summary motion now uses the shared `--quickforge-dur-*` / `--quickforge-ease-out` tokens, and the per-item `nth-child` fade stagger is gone (the design language forbids per-item waterfalls; only opacity fades are allowed).
- The "in progress" glyph is now a quarter arc spinning on a dimmed track ring instead of a static half-filled circle that breathed. The half-filled circle read as a fixed 50% progress, and the breathing scaled the whole glyph so the row's text pulsed with it. Only the arc rotates; the `todo_write` history card keeps the static shape because an in-progress row in a past snapshot is history, not work in flight. Under `prefers-reduced-motion` the spin stops and the track lightens to a 3/4 ring, so the state never collapses into the hollow "pending" circle.

### Fixed

- Rollback no longer returns "There is no conversation turn to roll back". The start index is clamped to the message range and every role anchors to its own turn (or to itself when it has no preceding user message), so a UI window that is momentarily out of step with the authoritative array truncates instead of refusing; an empty session is a no-op on both sides.
- Windowed scrolling no longer bounces to the bottom on the way up or jumps to the end on the way down: `loadMore` widens the window instead of sliding it, `resumeTail` no longer shrinks it, and the fallback for an unresolved anchor compensates for the height added above the viewport.
- Writing session metadata (title, pin, and the like) no longer overwrites `contextCompaction` with a flat record and drops its summary and history; metadata is merged field by field.
- Shared conversation snapshots sanitise every compaction summary in the history, not just the top-level one, and events are sanitised whenever a compaction exists.
- `run_workflow` failures collapse to an icon-only toggle (with the failure-step locator inside the expanded panel) and phase logs stay collapsed by default, instead of the error text pushing the phases out of view.
- "Show more" in a project section shares the session row class, so its left edge lines up with the session titles in both the expanded and collapsed sidebar.
- Deleting the last note on a page no longer leaves the pager on an empty page, and Dreaming list buttons no longer wrap onto two lines when the row content is long.

### Released

- Prepared `@shawnstack/quickforge@2.3.5` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.3.5.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.3.5.tgz
  ```

## [2.3.4] - 2026-10-27

### Added

- Background commands get their own inspector panel: a `background-tasks` tab with an all/running/finished filter, search, task rows, detail metadata, a log preview with follow-output, stop, and open-full-log. Running tasks come from the `backgroundCommands` snapshot while terminal state is derived from the session's `toolResult` details, so no new server endpoint was needed. The panel is opened from exactly two places — the pinned summary "background commands" block (`view all` plus the row body) and the composer's command icon.
- The model/provider settings page is now three layers: provider list (presets, draft rows), connection (protocol select, key saved on its own, collapsible headers), and model rows (inline save, visibility written immediately, per-model test, fetch from server). Storage shape is unchanged, and `POST /api/models/provider-discover` lists ids from the server's `/models` endpoint without requiring any configured model.
- The skills page is a filterable full-width list (keyword, source and status filters, source grouping, bulk enable/disable with undo) with a centred detail dialog that loads `SKILL.md` on demand.
- The project picker can create a workspace project inline (`POST /api/project/create`, with folder-name validation plus 409/403 mapping).
- The default context window is raised to 1M tokens.
- `run_command` terminal details now carry `startedAt` / `finishedAt` / `pid`, so the panel can show durations and process ids without extra requests.

### Changed

- Background command entry points were reduced to the two described above: the conversation header icon and the composer popover entry are gone, and the open request travels over a `quickforge:open-background-tasks` event bridge that the app only accepts for the current session.
- The provider connection layer no longer has a provider-level "test connection" button or section heading — per-model tests already cover this — and the whole provider-test path (route, `testState`/`IDLE_TEST` machine, list and detail ✓/✗ badges, dead i18n keys) was removed with it. A saved API key is now read on demand and revealed in place instead of staying an empty password field, and the reveal does not mark the connection dirty.
- The expanded tool list inside a running process stage is height-capped at `min(50vh, 18rem)` and scrolls inside its own region; while running it sticks to the newest row (with hysteresis so a manual scroll-up is respected) and reverts when collapsed.
- The background-tasks log output area is sized by its content with an 18rem cap instead of stretching to fill the detail pane, so long logs no longer push the task list down to two rows.
- The provider master/detail card follows the viewport (`max(34rem, min(52rem, 100vh - 13rem))`), and the per-model visibility switch was scaled to the row's action metrics so it no longer gets squeezed or overflows in narrow columns.
- Sidebar timeline rows share one time slot: running sessions show a spinner, finished-unread ones an emerald dot.

### Fixed

- `ask_user` receipts render the chosen options and the free-form remark as two segments, so a remark-only answer is no longer shown as bare text.
- Background command frames merge in place by `toolCallId` when the snapshot shrinks, instead of dropping locally appended messages.
- Hovering a background task row fades its meta text out from under the row actions instead of letting the two overlap.

### Released

- Prepared `@shawnstack/quickforge@2.3.4` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.3.4.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.3.4.tgz
  ```

## [2.3.3] - 2026-10-26

### Added

- The model selector next to the composer is rebuilt as a three-part popover: a pinned "custom models" entry at the top, a scrollable list grouped by provider with a `Vision` capability tag and a selection check, and a thinking-level slider along the bottom. The slider rolls its value through a single column of the five levels, uses a gradient track with one knob, and trails particles whose density and speed rise with the level (clipped to the track's rounded corners, disabled under `prefers-reduced-motion`). The thinking control therefore lives in one place instead of in a separate composer menu.
- The conversation trace view projects a session into Turn → Step → Tool with a three-track overview and an inspector, and the composer's model trigger now reads `model · thinking level` so the current reasoning effort is visible without opening the selector.

### Changed

- The `run_workflow` detail panel no longer draws a timeline. The axis squeezed the card column into a ~53px plot area, tick labels collided in narrow panels, and the track baseline never matched the summary rows. It is now an overview (status, duration, scale, derived stats, plus "N failed steps · locate" when a step failed), sticky phase headers, a light agent row that opens the same sub-agent run detail, `ToolMessage` tool rows, and collapsible logs. Script and result sheets moved to low-emphasis text buttons, and the script sheet opens by default when the payload carries one.
- Workflow detail step rows now reuse the chat tool card and the sub-agent summary card instead of a parallel hand-written row UI, so the process record reads the same in both places.
- Large frontend components were split into modules without changing behaviour: `ChatSidebar` went from 2216 to 1165 lines with a `chat-sidebar/` module set, `App.tsx` from 2431 to 2019 lines with six state-domain hooks and three region components, and `ChatPanelHostProps` was regrouped into five sub-interfaces.
- The monolithic `src/index.css` was split into a single ordered entry plus 38 domain modules; the module import order is the cascade contract, and the built CSS is rule-for-rule identical.
- `ask_user` confirmations accept an optional free-form remark, carried through as a final answer and persisted to `details.remark`.
- Session writes are guarded by a lease so a second window cannot interleave writes; observers get a read-only composer with a reason-specific notice.
- Opening a session no longer remounts the whole tree (session-open fast path M0–M3), and the composer hot path was pushed down so streaming updates do not re-render the message list.
- The setting to pick a default model and default thinking level is gone: new sessions inherit the model and level you last chose.

### Fixed

- Opening the model selector always showed the thinking level as "off": the slider renders before it is appended to the popover, so its row height measured 0, the rolling column never got a `translateY`, and only the first row (`off`) was visible while the knob sat at the correct level. The position now falls back to the root font size and is corrected once real layout is known.
- Switching models while the selector stays open now updates the slider, and an unsupported level (`minimal` from the provider side, or any invalid value) is normalised instead of producing a wrong label or broken geometry.
- The thinking-level menu was clipped by the composer card, and the trace tab's selected state no longer picks up a special tint.
- `run_workflow` results are no longer truncated, and workflow detail budgets are tiered by running versus terminal state so a trimmed run is explicitly marked.
- A completed todo summary no longer reappears in the composer after new messages, and no longer survives a reload after the round ended.
- Returning to a running session no longer hangs on "loading conversation".

### Released

- Prepared `@shawnstack/quickforge@2.3.3` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.3.3.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.3.3.tgz
  ```

## [2.3.2] - 2026-10-21

### Added

- Settings is regrouped into Basics, AI & Extensions, and Automation & Data, with a settings search box, an About section pinned to the bottom, and the low-frequency data management and network/device pages merged into single tabs. The appearance tab gains light/dark theme preview cards, grouped font sizes, and a live chat preview.
- The new-chat project picker shows the branch next to the project and reuses the branch selection menu, so a new conversation can start on a chosen branch without an extra round trip.
- `run_workflow` agent rows now stream into the same subagent run store as `run_subagent`, so status, errors, and process detail share one source of truth.

### Changed

- Server-side workflow trace budgets are tiered by running versus terminal state and trimmed by tool pairing, and a trimmed run is marked so the detail page can tell you the process record is incomplete.
- Settings search inputs declare `name`, `autocomplete`, `autocorrect`, `autocapitalize`, and `spellcheck`, and the LAN access password and custom provider API key are marked `new-password`, so browsers and password managers no longer prefill them as login fields.
- Pasted-text attachment tiles use the medium corner radius again; only their delete button stays fully round.

### Released

- Prepared `@shawnstack/quickforge@2.3.2` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.3.2.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.3.2.tgz
  ```

## [2.3.1] - 2026-10-20

### Changed

- Reworked the Goal v2 round driver to match the direct-continuation contract: every round is an execution round, the model can complete or block from that round, and errors disarm continuation instead of pausing for no-progress or repeated failures.
- Removed the Goal engine selector. New goals use v2; existing legacy sessions still keep the previous 13-state contract.
- Raised the workflow subagent detail budget so tool calls inside a workflow agent remain visible in the inspector.

### Released

- Prepared `@shawnstack/quickforge@2.3.1` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.3.1.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.3.1.tgz
  ```

## [2.3.0] - 2026-10-19

### Added

- Added scripted workflow orchestration with `run_workflow`. A short JavaScript script can coordinate named Agent Profiles and workspace tools through `agent`, `tool`, `parallel`, `pipeline`, `phase`, and `log`, with bounded budgets, one approval of the full script in the default permission mode, and per-step results in the chat card.
- Added Goal v2 as the default engine: four persisted phases (`active`, `paused`, `blocked`, `complete`), process-local armed/disarmed activation, an event log with compare-and-swap updates, and a round driver. New goals use v2; existing 13-state sessions keep the legacy engine, and Settings can switch the default.
- Added `get_goal`, `create_goal`, and `update_goal`, plus `/goal` status, edit, pause, resume, and clear. Goal tool calls render as borderless read-only cards.
- Added a single-line inline editor on the Goal strip for the objective, phase, and round progress.

### Changed

- Aligned workflow agent and tool rows with the external sub-agent and tool cards: tool rows expand in place, and agent rows open the Subagent inspector.

### Released

- Prepared `@shawnstack/quickforge@2.3.0` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.3.0.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.3.0.tgz
  ```

## [2.2.7] - 2026-10-16

### Added

- Added an MCP entry in the sidebar, directly above Agents. It opens the existing MCP settings page; the MCP item in Settings stays in place.

### Changed

- Shortened the base system prompt and prefers running commands in the background when that is feasible.

### Removed

- Removed the Settings channels feature, including the WeChat channel bridge, channel API, channel SSE session events, and channel title prefixes. ACP, sharing, notifications, and cross-tab sync are unchanged.
- Removed confirmed unused frontend exports, translation keys, and leftover CSS.

### Released

- Prepared `@shawnstack/quickforge@2.2.7` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.2.7.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.2.7.tgz
  ```

## [2.2.6] - 2026-10-14

### Fixed

- Fixed the final answer of a turn occasionally staying invisible until refresh: a closing frame with an empty tail no longer advances the delivery cursor ahead of the final answer, and a body arriving right after a collapsed process group no longer gets its whole line hidden by the fold.
- Fixed thinking blocks escaping the collapsed process group when a turn ends: they are folded back into the group on turn completion.

### Removed

- Removed the experimental agent context forgetting feature (`context_forget` / `context_recall` / `context_report`, the forgotten ledger and its placeholder projection, the per-request context-usage notice, the chat "trimmed from context" badges and its settings switch) that was introduced in this release window: repeated-trim behavior could not be stabilized, so the feature is fully withdrawn with no net change for users. Auto-compaction and chat rendering are unaffected.

### Released

- Prepared `@shawnstack/quickforge@2.2.6` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.2.6.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.2.6.tgz
  ```

## [2.2.5] - 2026-10-13

### Fixed

- Fixed a late final answer being folded into the collapsed process group: a final-answer marker captured during streaming no longer keeps priority after a newer answer arrives, so the latest answer stays outside the group without requiring a refresh.
- Fixed the browser console flooding with benign `ResizeObserver loop completed with undelivered notifications` errors: the global error handler now demotes them to debug level (visible only with `quickforge_debug=1`) while real errors keep their error level; added the `mobile-web-app-capable` meta tag alongside the Apple-specific one to clear the deprecation warning.
- Fixed file tool rows so filenames are clickable again without nesting an interactive control inside `<summary>`; the redundant eye button is removed for read/write/edit rows.

### Released

- Prepared `@shawnstack/quickforge@2.2.5` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.2.5.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.2.5.tgz
  ```

## [2.2.3] - 2026-10-10

### Fixed

- Fixed the final answer of a recovered turn still requiring a page refresh to appear: when the SSE reconnect state frame drives the recovery, `agent_end` was emitted before the `/messages` tail fetch landed (UI read the stale list) and the merged-in final message broadcast no event for non-goal sessions, so it stayed in memory without rendering. The reconcile now broadcasts `message_metadata_updated` whenever messages actually merge, keeps fetching when the tail spans multiple `/messages` pages (server page cap 500), and retries the full refetch on rollback/clear paths when it fails transiently.

### Released

- Prepared `@shawnstack/quickforge@2.2.3` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.2.3.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.2.3.tgz
  ```

## [2.2.2] - 2026-10-10

### Added

- Added description-first summaries for `run_command`: when the call carries a `description`, chat tool rows and the subtask marquee display the description first (hover shows the command as a tooltip); calls without a description keep showing the command.

### Fixed

- Fixed the final answer of a long-running turn occasionally disappearing until a page refresh: when an SSE reconnect window swallows the closing `message_end`/`agent_end` frames, the `/messages` tail fetch triggered by the reconnect state frame now retries with backoff (1s→16s, 5 attempts) instead of silently giving up, and the reconnect frame that reports the run finished also clears the lingering streaming partial and pending approvals.

### Released

- Prepared `@shawnstack/quickforge@2.2.2` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.2.2.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.2.2.tgz
  ```

## [2.2.1] - 2026-09-30

### Added

- Added background command execution for `run_command` (`run_in_background: true`): detached processes keep running across turns, stream output to command logs, and notify the original session on exit with a task notification.
- Added background-command presence: running background commands stay visible in the chat as running tool rows and appear in the composer running summary with per-item stop buttons; the composer console popup is fixed-width with in-row horizontal scrolling.
- Added subagent partial work report: partially finished subagent results are passed back to the parent model.
- Added process-fold refinements: stage children get a left indent with a 1px weakened connector line, pure-thinking sections no longer render an empty stage header, the innermost tool group was removed so stage headers open directly to tool rows, and streaming thinking rows stay visible at the group body when stage default expansion is off.
- Added tool-card details collapsed by default with a configurable "expand process stage by default" setting (`expandProcessStageByDefault`).
- Raised the default thinking level from medium to high.
- Aligned the plugins settings page to the MCP card structure, showing tool chips with improved layout.

### Changed

- Narrowed the language and thinking-level dropdowns to 8.5rem (new `row-control-compact`).

### Fixed

- Fixed file-path links swallowing the body text immediately following a path (including CJK text and punctuation).
- Fixed session idle recycling terminating running background commands after the 10-minute idle timeout.
- Fixed wide formulas causing a horizontal scrollbar across the chat message area; formula blocks now scroll locally on mobile.
- Fixed tool summaries, generated-image prompts, file lists, and subtask marquee lines being truncated with ellipses; long content now scrolls horizontally with overflow-side-only fades.
- Fixed subagent titles leaving a large gap before the command marquee on long outputs.
- Fixed thinking blocks appearing after tool calls that arrived later; thinking order is now restored by message-source order in all incremental paths.
- Fixed thinking-end flicker: streaming assistant messages commit in place at `message_end` (no full-line remount), process groups re-fold in the same frame after handback, and the right-side thinking hint collapses as soon as thinking ends.
- Fixed queued messages silently lost after switching sessions; they now auto-resend in the background with a fallback on switching back.
- Fixed file-name underlines appearing when hovering the whole tool row (now only on the file name itself).
- Fixed workspace inspector tabs in multi-tab mode: shorter tabs with title fade instead of ellipsis and the close button pinned to the right.
- Fixed a build failure caused by assigning to a read-only dataset.

### Removed

- Removed the retired QuickForge Cloud native tunnel from the Android app (plugin registration, storage, tunnel service, WebRTC/OkHttp dependencies, and navigation whitelist entries); the direct-connect page and notification service remain.

### Released

- Prepared `@shawnstack/quickforge@2.2.1` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.2.1.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.2.1.tgz
  ```

## [2.2.0] - 2026-09-22

### Added

- Added Hooks event system: run commands or webhooks on Agent events, with persisted execution history and paginated retrieval (300-entry cap with debounced writes).
- Added scheduled-task Goal execution and command dispatch, plus frequency dropdown options in the scheduled-tasks settings UI.
- Added Windows portable (no-install) executable packaging for the desktop app.
- Added file icons with click-to-preview in tool-card summaries; chat path links now support relative paths and use link styling.

### Changed

- Rebuilt the chat interface in React (chat surface, tool renderers, settings-page migration, storage-layer extraction).
- Aligned MCP and scheduled-tasks settings pages to the quickforge-settings design language; moved LAN-access explanation into a title info-tip.
- Smooth process fold-group expand/collapse animation (grid-template-rows transition with body-inner shell).
- Task capsules are collapsed by default and expand on click.
- Sent user messages anchor to the top of the viewport (12px margin, spacer compensation, live position correction with timeout fallback).
- Restructured the TodoWrite tool card and improved message scroll synchronization.
- Main layout dividers now wrap with rounded corners at a unified 60% strength.

### Fixed

- Clicking the thinking-process header while running now expands the thinking block.
- Sidebar project-session indentation adapts to sidebar collapse; subagent summaries hide the running-status icon.
- User-message action icons align with the bubble right edge.
- Settings-page session jumps go through open-session-from-settings with session-existence pre-checks.
- Restored cold-session actions; annotated Goal attachments missing on resume; Goal fixes and zombie-run cleanup; built-in MCP protection; runtime split and scheduled-task frequency fixes.
- Seven interaction-parity fixes after dependency removal.

### Removed

- Removed QuickForge Cloud entirely (server, frontend, tests, and docs).
- Removed the settings-page search box and the export-data conversation-history exclusion hint.
- Dead-code cleanup round two (dead routes, always-false confirm chains, zero-reference exports, orphan modules, direct `@emnapi` dependency).

### Released

- Prepared `@shawnstack/quickforge@2.2.0` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.2.0.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.2.0.tgz
  ```

## [2.1.0] - 2026-09-13

### Added

- Added Goal mode: `/goal <objective>` starts a read-only planning round and then executes automatically once the plan is saved at a normal turn end; evidence binds only real successful tool results, `complete` requires trusted evidence plus successful persistence, and goals that cannot be verified automatically land as `blocked` with reasons instead of waiting for a manual sign-off.
- Added unlimited cumulative Goal time with a configurable iteration budget: new goals run without an active-duration cap while the running strip shows the server-settled duration live via a 1-second interpolation ticker; the iteration budget defaults to 20 and is configurable (1–100) in Settings → General, and exhausted budgets can be extended in place per confirmation.
- Added Goal UI surfaces: persisted planning/execution stage dividers that live-sync across reloads, a shared target-style Goal icon for the pinned summary, capsule and Inspector entries, a grouped pinned-summary Goal section with criterion statuses and real finished-subagent counts (expanding shows all finished runs, up to 100), goal_report/todo_write tool cards aligned to the message font system with a lightly framed expanded body, and a P0 polish pass covering budget-extension navigation, failure-round divider icons and confirmation-copy drift.
- Added per-turn artifact cards and turn-level file rollback: per-session file backups now keep versioned snapshots tagged with turn and tool-call IDs, and the rollback dialog supports undoing a single turn's file changes, including single-file rollback.
- Added subagent run details showing the resolved model and thinking level in a centered meta line above the task description, including inherited-model resolution on the server.
- Added a new-chat task launcher with template plugin switching and randomized time-of-day greetings.

### Changed

- Redesigned the Goal inspector sidebar: scrollable content with a pinned action bar, segmented progress/edit switch, layered Button variants, status-tone header with localized timestamps, criterion status badges, budget meters with exhausted chips, and long notes collapsed behind a single "?" popover instead of stacked paragraphs.
- Simplified the goal control strip above the composer to a compact row (status + recorded duration + icon actions): the objective text moved out to the pinned summary and inspector, the recorded duration ticks up live and the strip anchors directly above the composer, and the cancel confirmation shows one sentence.
- Relaxed Goal exclusivity from workspace-level to session-level: multiple conversations (including global ones that share the default workspace, and projects pointing at the same directory) can each hold an active goal and run in parallel, and `/goal` no longer returns 409 because another conversation has an active goal; concurrent `/goal` calls in the same session still admit only one, with start/confirm/resume/revise/extend_resume serialized per session so same-session goal state cannot interleave.
- Retrying a turn that already produced tool results now keeps the full history and appends a short "Continue" message to resume, instead of truncating the conversation and losing completed tool calls; pure-text failures still regenerate in place.
- Simplified the reasoning-model label.

### Fixed

- Fixed built-in Agent Profile saves silently doing nothing: the 2-hour built-in runtime limit tripped the 60-minute form-cap guard without feedback; the save guard now matches the button's disabled condition.
- Fixed sidebar session rows so the whole row is clickable, with overlay guards against accidental clicks.
- Fixed the Goal inspector status-row "?" hint popover rendering one character per line; it now opens from the end of the status row and hugs the icon's right edge without clipping.

### Removed

- Removed the OpenCode ACP harness runtime and the harness concept entirely: sessions no longer carry a harness choice, the default Harness selector is gone from settings, the `harness/config-option`, `harness/mode`, and whole-session fork routes are deleted, and the OpenCode config/mode menus and runtime usage badge no longer render.
- Removed OpenCode-specific front-end handling: the OpenCode placeholder model for new sessions, `opencode_tool`/`todowrite` history rendering, and the OpenCode capability overrides in the chat capability table.

### Breaking Changes

- Existing OpenCode sessions degrade to QuickForge sessions on restore with no forward compatibility; persisted `harness`, `harnessSessionId`, and `openCodeUsage` fields are dropped. `.opencode/` directory ecosystem compatibility (skills, commands, AGENTS.md discovery) and QuickForge's own ACP Agent capability (`@agentclientprotocol/sdk`, `server/acp/`) are kept.

### Upgrade Notes

- The existing Node.js requirement remains `>=22.19.0`; no dependency reinstall beyond the normal package upgrade is required.
- Existing OpenCode sessions degrade to QuickForge sessions on restore (see Breaking Changes); `.opencode/` ecosystem compatibility and the ACP Agent capability are kept.
- Existing goals keep their original budgets; new goals default to 20 iterations with unlimited accumulated time, configurable in Settings → General.
- This release preparation covers the current `dev` application/runtime scope. Android builds and Android artifacts are not included.

### Released

- Prepared `@shawnstack/quickforge@2.1.0` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-2.1.0.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-2.1.0.tgz
  ```

## [2.0.0] - 2026-09-09

### Added

- Added session-level file change tracking and recovery: assistant replies can show cumulative changed-file cards with net line statistics, focused diff review, preview/external-open actions, and safe rollback backed by per-session shadow copies.
- Added automatic attachment handling for long pasted text, keeping large inputs out of the composer while preserving preview and system-open workflows.
- Expanded subagent workflows with capability-aware access controls, clearer sidebar actions, correlated lifecycle/AI-stream diagnostics, and more durable failed-run details.
- Added opt-out runtime diagnostics for event-loop delay, in-flight and slow HTTP requests, socket/SSE activity, and browser connection-pool queueing.

### Changed

- Improved desktop and storage isolation: Desktop now starts the local server in a separate process by default, and heavy session-state SQLite operations run on a dedicated worker thread to keep the UI and HTTP event loop responsive.
- Reduced request and streaming overhead with provider-key caching, faster session/backup paths, session-list request coalescing, shared Git status requests, lightweight Git branch probes, 50 ms SSE update throttling, and backpressure protection.
- Made workspace and AI operations more bounded: filename search prefers ripgrep with a behavior-preserving fallback, Git read operations propagate client cancellation, file-diff requests time out and can be retried, and synchronous AI routes use scenario-specific total budgets.
- Refined conversation recovery and feedback: terminal failures use a compact retry/details row with repeated-failure model-switch guidance, while user-stopped turns show a neutral stopped state instead of an error trail.
- Refined file review and workspace interaction with friendly no-change states, single-column diff line numbers, cumulative artifact deduplication, safer Inspector sizing, aligned headers and hover states, and a side-mounted branch menu for the pinned summary.
- Polished composer and sidebar interaction with borderless controls, a separate thinking-level selector, pinned-session exclusivity, stable status/time slots, larger row/header hit areas, and reduced refresh or streaming flicker.
- Split the oversized agent manager into focused session, event, harness, compaction, command, approval, subagent, and persistence modules without changing its public facade.

### Fixed

- Fixed settings selects that did not immediately reflect newly chosen values because Lit reactive accessors were shadowed by class fields.
- Fixed review tabs that could remain stuck on “opening” after a file was removed or a diff request stalled; terminal review states can now reload.
- Fixed message queues rebuilding unchanged DOM during streaming, sidebar loading indicators flashing during background refreshes, and empty pinned sections briefly appearing when returning to the page.
- Fixed manual stops producing an additional aborted-request error message and inappropriate retry affordances.

### Breaking Changes

- No known breaking changes were found in the released application, CLI, SDK entry point, persisted session data, or configuration formats.

### Upgrade Notes

- The existing Node.js requirement remains `>=22.19.0`; no dependency reinstall beyond the normal package upgrade is required.
- Existing workspaces, settings, and session data remain compatible. Normal startup maintenance and migrations continue to run automatically when needed.
- This release preparation covers the current `dev` application/runtime scope. Android builds and Android artifacts are not included.

## [1.10.2] - 2026-09-04

### Added

- Added a "Continue generating" action for terminal errors: it sends a continuation message without truncating completed tool progress, while failed HTTP prompts can retry the original message with capabilities and context references preserved.
- Added display-layer localization for known errors, including aborted requests, AI stream timeouts, failed fetches, and HTTP prompt failures, while retaining the original error text in persisted data.
- Added structured progress details to failed subagent tool results, preserving traces across refreshes and restoring the default and maximum subagent runtime to two hours.
- Applied the Todo planning rule to all eligible non-simple multi-step tasks, not only project tasks.

### Changed

- Changed automatic compaction to retain zero recent turns by default, with manual compaction compressing all currently eligible history.

### Fixed

- Fixed collapsed sidebar sections being reset to their expanded width after browser resize or zoom.
- Fixed the conversation Todo summary's completed-item icon to use the emerald completion color.
- Fixed project and task section dragging so it is clamped to the visible viewport instead of moving downward without bound.

### Released

- Prepared `@shawnstack/quickforge@1.10.2` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.10.2.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.10.2.tgz
  ```

## [1.10.1] - 2026-08-31

### Added

- Added a composer subagent running indicator: a static bot icon with an emerald count badge shows how many subagents are running in the current session; clicking it opens a live menu (agent name, task, elapsed time) that jumps to the Workspace Inspector subagent tab, with in-place DOM diffing so streaming no longer breaks hover.
- Added P0 subagent observability: structured lifecycle logs (started/completed/failed/timeout/abort-settle) correlated by parent/subagent session and toolCall, internal AI stream logging for subagent contexts, and idempotent single-WARN guards for session/global SSE connection failures.
- Added a pinned execution summary in the top-right corner: Git tools, Todo checklist, and subagent runs grouped as "running / finished" sections. On desktop it becomes a draggable panel/capsule that keeps its state and position across Workspace Inspector open/close, expands downward with viewport-aware max height, and pairs a Maximize2 capsule hint with the Minimize2 panel action.
- Added directory creation to the project picker: a "new folder" button with inline input at the top of the list that enters the new directory on success (name validation, whitelist-scoped `POST /api/filesystem/mkdir`); removed the hardcoded QuickForge installation root from the quick-access list.
- Added SSE reconnect health probing: when the backend becomes unreachable the UI shows "backend unreachable (health check failed)" with unlimited automatic retry, and on recovery compares bootId to surface "service restarted"; persistent disconnects escalate from an inline amber alert to a recovery strip above the composer with disconnect duration and environment-sorted guidance.
- Added weak-network recovery notices with upstream stream retry surfaced in the chat UI.
- Landed eight parallel-session improvements: non-blocking MCP (re)connects on restore, server process error guards (uncaughtException/unhandledRejection with graceful shutdown), removal of a double structuredClone on the persistence path, idle session eviction timeout reduced from 30 to 10 minutes, a Web Locks strict single-window guard with a static block notice for the second window, no auto-opening of the inspector or historical artifact previews on session switch, Workspace Inspector drag width up to min(1200px, 75% viewport), and icon-only composer controls when the chat area is squeezed below 640px (with hysteresis).
- Added first aid for browser renderer OOM: IndexedDB cache size estimation now uses recursive approximation with an in-memory metadata index instead of full JSON.stringify/materialization, and subagent running traces are truncated to the latest 50 messages (terminal results keep the full list).

### Changed

- Tightened the model stream safe-retry policy: transparent retries only happen before the first substantive event (max 2); once content has arrived, idle timeouts fail fast instead of re-running the turn, preventing duplicated generation and double billing.
- Simplified `write_file` / `edit_file` and OpenCode diff rendering: static colored `+N/−N` counts, a single smart line-number column, fewer captions, and no scrolling odometer animation (removed the diff-counter module); OpenCode diffs normalize line endings and report truncation explicitly.
- Simplified the second-window block notice to a static card after browser restrictions made scripted window switching unreliable.
- Made the runtime update check async with a non-blocking state snapshot, and removed the memory session note from the settings page.

### Fixed

- Fixed pinned summary inspector open paths: desktop keeps the panel across inspector open/close while narrow/mobile overlays close it first, and the 160ms close timer is preserved across suspension.

### Released

- Prepared `@shawnstack/quickforge@1.10.1` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.10.1.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.10.1.tgz
  ```

## [1.10.0] - 2026-08-27

### Added

- Added the composer message queue: messages typed while the AI turn is streaming are queued instead of dropped, then sent automatically in order when the turn ends. Queued items can be edited inline, deleted, promoted, and reordered by dragging the handle; a "send now" action injects the message at the next tool-call boundary through steering with an optimistic in-chat display (QuickForge sessions only; the queue pauses after a manual stop or error and can be resumed). Queue state persists per session in localStorage so a refresh mid-stream does not lose queued messages.

### Changed

- Removed the description text from the plugins settings page.
- Removed the high-risk warning banner from the LAN access settings page.

### Released

- Prepared `@shawnstack/quickforge@1.10.0` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.10.0.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.10.0.tgz
  ```

## [1.9.1] - 2026-08-27

### Added

- Collapsed the TodoWrite task summary into a centered progress capsule that expands back into the full checklist, with animated expand/collapse transitions and a green checkmark accent once all tasks complete.

### Changed

- Streamlined the cloud account settings page: removed the remote access status, cloud identity status, and connected devices sections; the Cloud API URL row is now a compact labeled form with its source caption, connection test, and save actions on one row.
- Removed the "enable cloud service" toggle row (instances already enabled keep their saved setting); removed the sign-in security hint text.
- Dimmed the sidebar "Show more" button to match the muted gray of section headers so it no longer competes with session titles.

### Fixed

- Checking for updates now honors the machine's npm configuration: it resolves the registry from `npm_config_registry` environment variables first, then the user-level `.npmrc` (including `@scope:registry` overrides), before falling back to the official registry.

### Released

- Prepared `@shawnstack/quickforge@1.9.1` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.9.1.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.9.1.tgz
  ```

## [1.9.0] - 2026-08-26

### Added

- Added read-only workspace document preview for PDF, DOCX, XLS, and XLSX files: a top-level document tab in the Workspace Inspector with file tree and `present_files` entries, lazy PDF page rendering, isolated DOCX rendering, and multi-sheet Excel pagination with a 5000-row cap.
- Added mobile H5 fullscreen adaptation: the session sidebar now spans the full screen, the Workspace Inspector opens as a fullscreen overlay, and its toggle is visible on all breakpoints.
- Added locally bundled Monaco editors: code and diff viewers load Monaco from the bundled build instead of the jsdelivr CDN, and slimmer read-only viewers drop the json/css/html/ts language workers.
- Added a vendored node-pty runtime: the npm package now ships four-platform prebuilds (win32/darwin × x64/arm64) so terminals work out of the box and offline; Linux without a self-installed node-pty degrades gracefully.
- Changed the TodoWrite pending status icon to a hollow circle to complete the three-state icon language.

### Changed

- Slimmed the published package: qf-agent binaries are no longer bundled (Cloud remote access reports unavailable unless `QUICKFORGE_QF_AGENT_PATH` points to an external binary) and frontend-only build dependencies moved back to devDependencies, cutting consumer installs by roughly 93 MB.
- Large session persists now use a single-pass canonical JSON encoder with chunked yielding between batches, and the slow-persist log threshold moved from 1000 ms to 200 ms.
- Switched SQLite `synchronous` from FULL to NORMAL (user-approved tradeoff): commits no longer fsync per transaction; process crashes remain safe, with a bounded loss window on OS crash or power loss since the last checkpoint.

### Fixed

- Background `git status` requests now abort on unmount or scope change and time out after 20 seconds, so slow repositories can no longer exhaust the browser's HTTP/1.1 connection pool and stall every other request.
- The global agent event stream flushes SSE headers immediately, removing up to 15 seconds of first-byte latency.
- Cloud model catalog endpoints no longer block the UI on slow upstreams: fetch timeouts map to 504/502 responses, the catalog degrades to local and custom models after a 2-second wait, and failures are negatively cached for 30 seconds.

### Released

- Prepared `@shawnstack/quickforge@1.9.0` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.9.0.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.9.0.tgz
  ```

## [1.8.1] - 2026-08-25

### Added

- Added Skills and MCP source rows to the context usage breakdown.
- Added a read-only workspace Side Chat with a shared conversation surface and isolated tool capabilities.
- Added the TodoWrite task summary above the composer for active task tracking.
- Added a running-state light sweep for tool call titles and parameter summaries.

### Changed

- Polished Tasks collapse behavior and subagent tab presentation.
- Refined sidebar session expansion: Projects timeline, project conversations, and Tasks now show five sessions initially and add five at a time through an explicit Show more row, with shared middle scrolling and stale-load guards.
- Routine startup no longer repeats optional Share, LAN Access, or Scheduled Runs integrity scans; first cutover validation and the central SQLite open, schema, and migration gates remain strict.

### Fixed

- Prompt model configuration errors now display their specific cause in chat.
- Corrected sidebar new-chat Workspace routing.
- Removed the duplicate Side Chat title entry.
- Removed the TodoWrite summary bottom border.

### Released

- Prepared `@shawnstack/quickforge@1.8.1` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.8.1.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.8.1.tgz
  ```

## [1.8.0] - 2026-08-24

### Added

- Added the built-in `/commit [message]` slash command for project sessions: it stages only explicitly selected task-related files, generates a commit message from the diff and repo style when omitted, forbids edits, writes, subagents and `git add .`/`-A`/`--all`, stops on validation failure, and never pushes, tags, or publishes.
- Added a "Custom models" entry at the bottom of the main chat model selector (desktop popover and mobile drawer) that closes the selector and then opens the `customModels` settings page; shared conversations and agent forms keep the entry hidden.
- Added slash menu extension with `@` file references: bare `@` browses from the project root, directories open level by level, and text filters only the current level.
- Added the plugin tag pipeline: selected plugins now render as chips on the user message and persist through retries and shares.
- Added drag-and-drop reordering for sidebar project and task blocks, with clamped drag bounds.
- Added per-session isolation and restore for Workspace Inspector state (expanded/collapsed flags, tabs, active panel, and review sub-views).

### Changed

- Temporarily disabled the server-side `generate_image` tool.
- Removed the "simplest implementation and minimal-change rules" wording from the base system prompt.
- Refreshed slash menu names and icons and refined Composer control hover feedback.

### Fixed

- The slash menu now dismisses when clicking anywhere outside the command area, and does not reopen from no-argument refreshes until the next real input.
- Clicking a slash chip in the composer no longer reveals the raw command text.
- Pinned and archived session state is now cleared with the corresponding resets.

### Released

- Prepared `@shawnstack/quickforge@1.8.0` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.8.0.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.8.0.tgz
  ```

## [1.7.12] - 2026-08-20

### Added

- Added the `ask_user` tool with in-chat question cards, persistent answer details, skip and timeout handling, review/edit flows, mixed choices plus notes, unified navigation, and Enter-to-confirm custom input.
- Added live write/edit diff feedback: odometer-style `+/-` line counters plus structured unified-diff rendering with line numbers, file headers, omitted-range separators, dark-theme contrast, and character-level change highlighting.
- Added subagent current-tool marquee summaries with parameter previews, horizontal overflow animation, rolling tool transitions, gap memory, reconnect-safe views, and responsive remaining-width layout.
- Added a centered scroll-to-bottom control with unread counts, interrupted smooth-scroll handling, reduced-motion support, and automatic tail-follow recovery.
- Added shared six-line input clamping for long user messages and subagent task details, with accessible expand/collapse controls and unified message-bubble styling.
- Added a waiting ring on the composer stop button before the first assistant output arrives.

### Changed

- Expanded thinking blocks are capped at `min(60vh, 20rem)` with contained inner scrolling, preventing long reasoning output from stretching the chat page.
- Refined chat and Inspector presentation: input bubble borders are softer, long-input spacing no longer amplifies template whitespace or overlaps controls, and the outer subagent trace card frame was removed while preserving internal grouping.
- Added and refreshed design mockups for `ask_user`, diff counters and views, input clamping, subagent marquee transitions, and the scroll-to-bottom control.

### Fixed

- Diff odometer counters no longer duplicate after their DOM roots move, and running counters retain their intended template classes and animation state.
- Subagent marquees no longer duplicate views after reconnecting and continue to use the full remaining summary-row width.
- A damaged or non-object `sessions-metadata.json` bucket no longer blocks startup import; valid session bodies continue importing with derived metadata and diagnostics.

### Released

- Prepared `@shawnstack/quickforge@1.7.12` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.7.12.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.7.12.tgz
  ```

## [1.7.11] - 2026-08-20

### Added

- Session storage v2 (schema v11): every conversation is now stored exactly once — small session rows plus append-only per-message rows and tiny tombstones — replacing the old multi-copy layout that bloated real libraries to gigabytes. Deleting sessions reclaims disk space immediately via incremental vacuum, and an empty database with existing JSON session files performs a one-shot idempotent import on startup.
- Startup maintenance window: the server listens immediately and serves a migration progress page while background initialization runs; the UI recovers automatically when boot races the maintenance window instead of showing a dead error card.
- Server logs now use local-time timestamps with local-date rotation and record slow initialization steps (>=500ms) to surface startup blockers.

### Changed

- Large-library startup and runtime performance: metadata reads no longer load full session snapshots (fixes a 4GB-heap OOM crash on multi-gigabyte libraries), startup `quick_check` is gated behind a process cache and 7-day marker, auto-archive no longer blocks startup with full-body scans, and session pagination dropped per-request full verification.
- Session cutover digests are unified on byte-order sorting, and the WAL is truncated after promotion; a mixed-bucket digest mismatch that forced full migration replays (30-167s startups) on every launch is fixed.

### Fixed

- Archived conversations can be permanently deleted again: paired metadata deletes are accepted and in-memory agents are destroyed before persisted state removal, closing the revival path.
- The appearance font-size slider no longer flickers while dragging; previews coalesce per animation frame with dirty-check applies.
- Sidebar pinned and per-project conversation lists are capped at five rows with internal scrolling.
- Prepared statements are reused in cutover import loops for large libraries.

### Released

- Prepared `@shawnstack/quickforge@1.7.11` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.7.11.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.7.11.tgz
  ```

## [1.7.10] - 2026-08-19

### Added

- Session model bindings now refresh automatically when custom provider models change: adding or editing custom providers propagates the updated model list to live agent sessions, so model picks stay valid without recreating the session.

### Fixed

- Context usage now reports pure input usage and drops the misleading reserved-output row; reserved output tokens are clamped to the real request budget instead of overstating context pressure.
- Session-state SQLite cutover now streams end to end for large libraries and tolerates metadata-only orphan records (excluded with diagnostics instead of blocking migration).
- Deleting or archiving sessions no longer triggers an infinite load-more loop in the sidebar history list: pagination loaders converge totals when an offset page makes zero progress after dedupe.
- Archiving a conversation now removes it from the sidebar locally instead of forcing a full refresh, eliminating loading-placeholder flicker, sentinel remounts, and page shrink-refill above 20 items.
- The sidebar conversations section scrolls internally with the footer divider kept visible; subagent run detail tabs follow the configured message font size.
- Concurrent restores for the same session are deduplicated and key-persistence locks are tracked per session, so racing restore and persist cycles no longer double-spawn agents or interleave state writes.

### Released

- Prepared `@shawnstack/quickforge@1.7.10` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.7.10.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.7.10.tgz
  ```

## [1.7.9] - 2026-08-18

### Changed

- Raised the default startup health-check window from 15 seconds to 5 minutes for `qf start` / `qf lan` / `qf restart` and the `startQuickForge` SDK / Desktop entry. Slow disks and antivirus-scanned first-run SQLite migrations no longer abort startup before the local API is ready.
- Startup health polling now stops as soon as the spawned server process exits, so genuine crashes still fail within seconds with the real exit code instead of waiting out the full window.

### Released

- Prepared `@shawnstack/quickforge@1.7.9` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.7.9.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.7.9.tgz
  ```

## [1.7.8] - 2026-08-18

### Added

- Migrated scheduled task runs, session state, share links, and LAN access configuration to transactional SQLite authoritative storage (schema v9) with JSON mirroring, atomic backup/restore, a shadow-verified query index, and offline export/downgrade maintenance tools; authorization checks fail closed during any state anomaly.
- Added IndexedDB read-only cache layers to cut repeated transfers: session message snapshots (restore and incremental SSE writes), workspace file tree and file content, stale-while-revalidate startup settings, and HTTP ETag (304) negotiation for workspace previews.
- The `qf-agent` first device authorization is now auto-approved when a valid local desktop Cloud session exists; remote-client-triggered lifecycle changes keep manual approval, and the default Cloud URL is now `https://qf.shawnstack.com/`.
- Desktop builds now raise native system notifications for finished background tasks, restoring the window and conversation on click.
- Subagent runs open as live-updating Workspace Inspector tabs with full task, tool-call, and trace details shared with inline chat cards.

### Fixed

- The sidebar footer settings stay visible when expanding many projects; over-tall project/pinned sections now scroll internally instead of clipping the footer.
- Subagent tool failures now surface error details instead of a generic summary.
- Skill frontmatter `name` may differ from the skill directory name.
- Duplicate file previews reuse the same inspector tab instead of opening a new one; unified the agent profile edit action label.

### Released

- Prepared `@shawnstack/quickforge@1.7.8` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.7.8.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.7.8.tgz
  ```

## [1.7.7] - 2026-08-12

### Changed

- Allowed the QuickForge Cloud service URL to use HTTP for any host (HTTPS remains supported); invalid user-entered URLs now fail with HTTP 400 instead of 500, and validation messages no longer reference the `QUICKFORGE_CLOUD_URL` environment variable. HTTP is intended only for trusted self-hosted services or intranet gateways, because Cloud credentials are sent as a Bearer token and would otherwise travel in plain text.

### Fixed

- Auto-compaction now re-checks the threshold whenever a new message arrives after a rolling compaction (no longer fixed to three new messages), and refreshes context usage immediately after compaction instead of showing stale pre-compaction provider usage; a fresh assistant usage entry restores provider-authoritative accounting, including rollback-redelivery scenarios.
- Aligned settings select controls to the same width and set the trigger label font to match the option menu.
- Reworked the Windows NSIS installer so an upgrade no longer shows a dialog when the old uninstaller fails; the installer self-heals by requesting a clean quit and, after a timeout, cleaning up leftover QuickForge processes in the install directory.

### Released

- Prepared `@shawnstack/quickforge@1.7.7` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.7.7.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.7.7.tgz
  ```

## [1.7.6] - 2026-08-11

### Added

- Bundled the `qf-agent` remote agent for all five platforms (`win32-x64`, `darwin-x64`, `darwin-arm64`, `linux-x64`, `linux-arm64`) with macOS/Linux execute-bit fallback before launch.
- Added the OpenCode ACP harness: default Harness selection in settings, config-option/mode menus, runtime usage badge, and whole-session conversation forking.
- Added built-in Agent profile overrides for both model and thinking level, with per-field `inherit` reset and runtime subagent consumption.
- Hardened the Android remote tunnel with signal reconnect backoff, network-change ICE restart, backpressure gating, and browser Service Worker notifications on Android remote clients.

### Changed

- Conversations render in full on restore instead of windowed pagination; new chats honor the selected default Harness.
- Raised the default Cloud and connection `maxTokens` to 32768.
- Simplified the plugin management page and refined default model options.

### Fixed

- Auto-compaction now aligns the tail budget cut to the containing user-turn boundary on both server and UI.
- Stabilized plugin suggestions and the composer plus menu, deduplicated concurrent session loads, and corrected the compaction notice position.
- Restored Cloud URL security restrictions (remote addresses must use HTTPS; only loopback allows HTTP) and synced the device-authorization client contract test.

### Released

- Prepared `@shawnstack/quickforge@1.7.6` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.7.6.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.7.6.tgz
  ```

## [1.7.5] - 2026-08-06

### Added

- Added QuickForge Cloud account Device Flow, managed cloud models, service configuration, secure credential storage, and idempotent chat requests.
- Added conversation turn navigation and windowed message rendering for large chat sessions.
- Added share-link management with editable permissions and passwords, model visibility controls, and persistent conversation sorting preferences.
- Bundled the Skill Creator skill by default.

### Changed

- Redesigned the Android server picker, added server profile aliases, and refined mobile server management.
- Improved model selection, sharing, Markdown resource handling, cloud localization, and default agent execution timeouts.
- Renamed the bundled plugin identifiers from `openai-documents`, `openai-presentations`, and `openai-spreadsheets` to `documents`, `presentations`, and `spreadsheets`, while migrating existing enabled states and configuration.

### Fixed

- Allowed authenticated Tailscale mobile clients to use the host QuickForge Cloud connection, models, and quota while continuing to reject ordinary LAN, public, and unauthenticated requests.
- Hardened Cloud request validation, cache writes, idempotency persistence, runtime generation, and state-changing request protection.
- Stabilized large-session loading, localized generation-conflict errors, corrected sidebar interactions, blocked encoded Markdown traversal paths, and improved tool-action accessibility.

### Released

- Prepared `@shawnstack/quickforge@1.7.5` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.7.5.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.7.5.tgz
  ```

## [1.7.4] - 2026-08-04

### Added

- Added Android remote-server support with multiple server profiles, Tailscale connectivity, task notifications, and updated launcher assets.
- Added conversation archive actions, ACP channel labeling and event-driven updates, and improved WeChat channel diagnostics.
- Expanded `present_files` into general artifact presentation for Browser- and Reader-compatible files, including Markdown, CSV/TSV, logs, SQL, Swift, Kotlin, Dockerfile, and Makefile outputs.
- Added Desktop PAC proxy configuration, LAN access improvements, session pagination, and browser caches for model and application data.

### Changed

- Redesigned mobile settings navigation and model selection with drill-down pages and bottom sheets.
- Improved mobile chat context, project and branch visibility, default-project selection, and the responsive conversation actions menu.
- Optimized conversation history restoration, session switching, API loading, workspace state handling, and task completion feedback.

### Fixed

- Prevented hanging provider requests and retried transient failures more reliably.
- Fixed terminal reconnection behavior, macOS Desktop renderer startup, active workspace file refresh, and external project opening.
- Preserved project expansion state, constrained artifact presentation to explicit user intent, and simplified CLI updates.

### Released

- Prepared `@shawnstack/quickforge@1.7.4` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.7.4.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.7.4.tgz
  ```

## [1.7.3] - 2026-07-30

### Added

- Added system and manual proxy modes.
- Added workspace tabs drag-and-drop reordering.

### Fixed

- Fixed project switching so it no longer expands all projects.
- Kept projects collapsed while reordering.
- Retried transient provider failures.
- Refined pinned Git summary popover sizing and responsive positioning.

### Released

- Prepared `@shawnstack/quickforge@1.7.3` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.7.3.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.7.3.tgz
  ```

## [1.7.2] - 2026-07-27

### Added

- Added right-panel tab cleanup actions for managing workspace inspector tabs more efficiently.

### Changed

- Optimized workspace operations, chat streaming hot paths, and related state handling.
- Simplified the workspace resize handle and removed the obsolete MCP bulk reconnect action.

### Fixed

- Hardened agent, MCP integration, and plugin lifecycle cleanup.
- Improved scheduled-task execution and workspace Git handling.
- Refined sidebar sizing, workspace layout alignment, and settings workspace corners.

### Released

- Prepared `@shawnstack/quickforge@1.7.2` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.7.2.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.7.2.tgz
  ```

## [1.7.1] - 2026-07-24

### Changed

- Enhanced workspace fullscreen toolbar interactions and refined the Files landing layout.

### Fixed

- Improved workspace preview error handling and recovery actions.
- Excluded local projects from settings backups.

### Released

- Prepared `@shawnstack/quickforge@1.7.1` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.7.1.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.7.1.tgz
  ```

## [1.7.0] - 2026-07-23

### Added

- Added automatic conversation archiving.
- Improved workspace reader layout with a toggleable, resizable file navigation panel, path breadcrumbs, and external open actions.

### Fixed

- Improved conversation compaction handling.
- Refined conversation workspace separators.

### Released

- Prepared `@shawnstack/quickforge@1.7.0` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.7.0.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.7.0.tgz
  ```

## [1.6.13] - 2026-07-20

### Added

- Added conversation image generation assets and documented generated-image rendering behavior.
- Added Material file icons, a repository initialization command, and configurable tool display modes.
- Added asynchronous conversation title updates to keep title generation out of the main response path.

### Changed

- Collapsed workspace file-tree folders by default and removed obsolete frontend compatibility modules.
- Refined process folding and preferred server-reported context usage after conversation compaction.

### Fixed

- Fixed desktop title-bar theme synchronization and untracked-directory expansion in the workspace review list.

### Released

- Prepared `@shawnstack/quickforge@1.6.13` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.6.13.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.6.13.tgz
  ```

## [1.6.12] - 2026-07-16

### Added

- Added conversation loading feedback and a compact context-usage ring with a detailed tooltip.

### Changed

- Refined process timelines, subagent displays, tool metadata, and streaming text styles for clearer chat progress feedback.
- Reduced the context-usage indicator size to better align with surrounding chat controls.

### Fixed

- Fixed opening resolved project paths in external applications.

### Released

- Prepared `@shawnstack/quickforge@1.6.12` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.6.12.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.6.12.tgz
  ```

## [1.6.11] - 2026-07-15

### Added

- Added global memory management across the server, settings UI, local tools, and system prompts, with focused server and frontend test coverage.

### Changed

- Translated Agent-related terminology in the interface and supporting documentation into Chinese.

### Fixed

- Limited assistant message actions to the final message of each completed turn and kept them hidden during active streaming.

### Released

- Prepared `@shawnstack/quickforge@1.6.11` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.6.11.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.6.11.tgz
  ```

## [1.6.10] - 2026-07-14

### Added

- Added section-based settings backup and restore controls for selecting the configuration areas to export or import.
- Added external-editor opening for changed files in the workspace review panel.
- Added a commit action directly to the workspace review tab.
- Added automatic title-bar Git status refreshes after workspace write tools complete.

### Fixed

- Kept the Git dialog open after terminal toggle and related Git actions.

### Released

- Prepared `@shawnstack/quickforge@1.6.10` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.6.10.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.6.10.tgz
  ```

## [1.6.9] - 2026-07-13

### Added

- Added managed Markdown agent profiles with capability policies, model and thinking-level controls, and inline temporary subagent support.
- Added Git staging and unstaging actions, inline diff previews, and clearer file navigation to the workspace review panel.
- Added safe, on-demand Mermaid diagram previews for Assistant Markdown and Workspace Markdown Reader fenced code blocks, with preview/source switching and source fallback when rendering fails.
- Added a vision-model toggle for custom providers.

### Changed

- Improved workspace and chat workflows with persistent inspector tabs, draft restoration, deleted-project recovery, safer project request handling, and clearer process timing and folding.
- Refined the Git commit and push workflow with staged-file selection, detached HEAD handling, and push retries.
- Polished agent profile, workspace changes, sidebar, workspace opening, and subagent task interfaces.

### Fixed

- Prevented stale streamed state from overriding a conversation rollback.
- Split workspace opening from workspace selection and refined the sidebar toggle interaction.

### Released

- Prepared `@shawnstack/quickforge@1.6.9` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.6.9.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.6.9.tgz
  ```

## [1.6.8] - 2026-07-09

### Changed

- Upgraded `@earendil-works/pi-agent-core` and `@earendil-works/pi-ai` to `0.80.3`, and switched `streamSimple` usage to the compatibility entrypoint required by the newer `pi-ai` package.
- Added a Husky pre-commit lint hook to catch lint issues before commits.

### Fixed

- Improved IntelliJ IDEA detection on Windows for workspace opening.

### Released

- Prepared `@shawnstack/quickforge@1.6.8` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.6.8.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.6.8.tgz
  ```

## [1.6.7] - 2026-07-09

### Added

- Added workspace open menu options, including IntelliJ IDEA launch support and macOS VS Code opening support.
- Added title bar Git controls and settings search.
- Added browser-style workspace inspector tabs and file reader support.

### Changed

- Refined workspace inspector tab controls, right-panel workspace tabs, Git summary, and tab UI polish.
- Adjusted typography scaling and restored compact default font size.
- Removed sidebar conversation rename buttons.

### Fixed

- Raised the workspace open menu overlay above surrounding UI.
- Kept the workspace inspector mounted when closed to preserve state.
- Prevented duplicate chat messages.

### Released

- Prepared `@shawnstack/quickforge@1.6.7` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.6.7.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.6.7.tgz
  ```

## [1.6.6] - 2026-07-07

### Fixed

- Filtered duplicate desktop release asset names before GitHub Release upload and skipped internal `builder-debug.yml` metadata to avoid release asset overwrite races.

### Released

- Prepared `@shawnstack/quickforge@1.6.6` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.6.6.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.6.6.tgz
  ```

## [1.6.5] - 2026-07-07

### Fixed

- Hardened the Desktop Build release job by ignoring deleted tag events, verifying release tags, checking the resolved GitHub Release tag, and retrying asset uploads.

### Released

- Prepared `@shawnstack/quickforge@1.6.5` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.6.5.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.6.5.tgz
  ```

## [1.6.4] - 2026-07-07

### Fixed

- Switched the Desktop Build release job to GitHub CLI asset uploads with `--clobber`, avoiding transient GitHub Release asset update and upload `Not Found` failures.

### Released

- Prepared `@shawnstack/quickforge@1.6.4` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.6.4.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.6.4.tgz
  ```

## [1.6.3] - 2026-07-07

### Added

- Redesigned the settings workspace with clearer navigation and section structure.

### Changed

- Refined backup export/import defaults so core settings are the recommended path, while conversation history remains an advanced option.
- Clarified runtime, desktop port, and desktop update documentation for CLI and Electron usage.
- Simplified the skills tooltip copy and improved terminal/sidebar interaction polish.

### Fixed

- Fixed session pin metadata persistence races and sidebar conversation action hit areas.
- Added safeguards and tests for large backup inspection, settings-only restore flows, and safety backup scope selection.

### Released

- Prepared `@shawnstack/quickforge@1.6.3` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.6.3.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.6.3.tgz
  ```

## [1.6.2] - 2026-07-06

### Added

- Automatically creates a GitHub Release and uploads Windows, macOS, and Linux desktop build assets when the `Desktop Build` workflow runs from a `v*` tag.

### Released

- Prepared `@shawnstack/quickforge@1.6.2` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.6.2.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.6.2.tgz
  ```

## [1.6.1] - 2026-07-06

### Fixed

- Set a safe Linux executable name (`quickforge`) for Electron AppImage builds so scoped npm package metadata no longer produces an invalid `@shawnstackquickforge` path.
- Added Linux desktop metadata for window association and an explicit `Utility` category.

### Released

- Prepared `@shawnstack/quickforge@1.6.1` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.6.1.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.6.1.tgz
  ```

## [1.6.0] - 2026-07-06

### Fixed

- Added Linux AppImage build dependencies in the desktop workflow by installing FUSE 2 compatibility libraries (`libfuse2t64` with `libfuse2` fallback) and enabling `APPIMAGE_EXTRACT_AND_RUN=1` for AppImage tooling on Ubuntu runners.

### Released

- Prepared `@shawnstack/quickforge@1.6.0` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.6.0.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.6.0.tgz
  ```

## [1.5.9] - 2026-07-06

### Fixed

- Disabled electron-builder's implicit publish behavior for desktop builds so tag-triggered workflow runs only build and upload artifacts, without requiring `GH_TOKEN` or creating GitHub Releases automatically.

### Released

- Prepared `@shawnstack/quickforge@1.5.9` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.5.9.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.5.9.tgz
  ```

## [1.5.8] - 2026-07-06

### Fixed

- Updated CI and desktop build workflows to use Node.js 22.19.x, matching the current dependency engine requirements.
- Locked the `@emnapi/core` and `@emnapi/runtime` peer dependencies required by the Linux CI install tree so `npm ci` can resolve the package lock consistently.

### Changed

- Documented Node.js 22.19+ as the required runtime in README and workflow wiki docs.

### Released

- Prepared `@shawnstack/quickforge@1.5.8` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.5.8.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.5.8.tgz
  ```

## [1.5.7] - 2026-07-06

### Added

- Added icons to settings tabs to make the settings sections easier to scan.

### Changed

- Refined sidebar typography and session timestamp styling for a more balanced interface.

### Released

- Prepared `@shawnstack/quickforge@1.5.7` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.5.7.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.5.7.tgz
  ```

## [1.5.6] - 2026-07-03

### Added

- Added a sidebar entry for starting new chats and improved project-session controls for browsing and launching workspace conversations.
- Added a workspace-style settings page that brings management views into a consolidated settings experience.

### Changed

- Refined sidebar, settings, empty-chat project picker, chat content width, icon stroke, and font-size controls for a more consistent interface.
- Consolidated management pages into settings to reduce navigation fragmentation.

### Fixed

- Persisted pending approval state so interrupted approval flows survive state writes.
- Isolated desktop runtime startup and polished the settings layout and tray icon behavior.

### Released

- Prepared `@shawnstack/quickforge@1.5.6` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.5.6.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.5.6.tgz
  ```

## [1.5.5] - 2026-07-02

### Added

- Configured platform-specific installer icons for Electron desktop builds (mac `.icns` and linux `.png`), aligning the native installer branding with the gray-and-black app icon palette.

### Changed

- Bumped the auto-compact default `keepRecentTurns` from `2` to `3` so that more recent conversation turns are preserved when the rolling context compression triggers.

### Fixed

- Preserved the `archivedAt` field when persisting a session in `agent-manager`, preventing archived conversations from losing their archived state on subsequent writes.
- Aligned the desktop titlebar theme and branding, and synchronized the desktop theme with the native installer appearance.

### Released

- Prepared `@shawnstack/quickforge@1.5.5` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.5.5.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.5.5.tgz
  ```

## [1.5.4] - 2026-07-01

### Added

- Added an Electron desktop app entry that reuses the same QuickForge local service and frontend build output for Windows/macOS/Linux desktop builds.
- Added desktop build scripts and a GitHub Actions `Desktop Build` workflow for producing platform-specific desktop artifacts without publishing npm automatically.
- Added npm-importable startup API metadata while preserving the existing `qf` / `quickforge` CLI entry points.

### Changed

- Polished the desktop shell with system tray support, localized tray labels, titlebar spacing, and app icon handling for desktop builds.
- Refined workspace and sidebar UI details, including hover feedback, overview panel layout, and workspace changes placement.
- Kept Electron and desktop-only resources isolated from the npm runtime package whitelist.

### Fixed

- Preserved attachments when switching models.
- Ran settings updates through the external update supervisor to avoid replacing the active process directly.

### Released

- Prepared `@shawnstack/quickforge@1.5.4` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.5.4.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.5.4.tgz
  ```

## [1.5.3] - 2026-06-30

### Changed

- Split the monolithic runtime `config.json` into per-store files so each configuration domain is persisted and written independently:
  - `settings.json` (general app preferences, no longer holds MCP servers).
  - `mcp-servers.json` (MCP promoted from a nested `settings.mcpServers` key to its own store with an independent write queue).
  - `providers.json` (custom model provider definitions and their API keys kept together as strongly-coupled data under a shared write queue).
  - `plugins.json` and `projects.json` (each with its own file and write queue).
- Demoted `config.json` to metadata only (`layoutVersion: 2`) after a one-time idempotent migration (`migrateSplitConfig()`), with a read-side fallback to legacy sections for interrupted migrations.

### Added

- Added MCP servers as a first-class backup section; importing an older backup automatically lifts `settings.mcpServers` into the new `mcp` section.
- Added a merge restore mode for backups (backup wins on conflict, local-only entries preserved) covering settings, MCP, provider keys, custom providers, projects, scheduled tasks, and conversations.
- Added tests covering the config split migration, read-side fallback, shared `providers.json` store, and the backup merge/replace modes.

### Released

- Prepared `@shawnstack/quickforge@1.5.3` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.5.3.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.5.3.tgz
  ```

## [1.5.2] - 2026-06-30

### Added

- Added the ability to archive conversations instead of permanently deleting them.
- Surfaced the right-side workspace toggle tooltip according to its expand/collapse state.

### Changed

- Split the chat panel decoration logic into focused modules and extracted scheduled task utilities into a reusable module, with added test coverage for the scheduling helpers.
- Improved streaming performance by skipping artifact extraction and process decoration for stable turns, and omitting redundant scroll writes when pinned to the bottom.
- Delayed the conversation sidebar hover tooltip to avoid re-render churn when quickly moving across the list.

### Fixed

- Stored composer drafts locally so in-progress input is restored across reloads.
- Restricted automatic preview to `present_files`; `write_file`/`edit_file` no longer auto-open a preview tab.
- Prevented historical previews from re-opening after a refresh.
- Aligned the subagent trace border color.

### Released

- Prepared `@shawnstack/quickforge@1.5.2` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.5.2.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.5.2.tgz
  ```

## [1.5.1] - 2026-06-29

### Added

- Added a background update checker that runs asynchronously on startup, surfaces an update reminder in the lower-left corner, and lets you configure the update check frequency on the About settings page.
- Added image thumbnails, a preview entry, and file-type icons across the workspace file tree and changes list.
- Added automatic file preview: invoking `present_files` opens the preview pane without format restrictions, and Markdown artifacts render as preview tabs in the sidebar.
- Added an appearance settings panel with theme and font size options.
- Relaxed subagent workspace requirements and expanded file preview limits.

### Changed

- Improved responsiveness by skipping redundant list refreshes when switching sessions and debouncing font-size preview updates.
- Removed stray dark divider lines in the overview command and the channel log expansion for visual consistency.

### Fixed

- Hid the upper-right console and workspace icons when opening the settings dialog.

### Released

- Prepared `@shawnstack/quickforge@1.5.1` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.5.1.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.5.1.tgz
  ```

## [1.5.0] - 2026-06-26

### Added

- Added an ACP (Agent Communication Protocol) agent server with enhanced session context, keep-alive, and per-workspace subagent resolution.
- Added a channel framework with a WeChat bridge, including workspace selection and stabilized channel sessions.
- Replaced YOLO mode with explicit agent access modes for finer control over what the agent can do.
- Allowed loading file-based agent profiles from project and user `agents` directories.
- Simplified the custom model configuration UI with presets and a connection test, and updated the composer model selector menu.
- Enhanced the artifact workspace preview and added file-edit diff stats to tool summaries.
- Gave global conversations a default workspace and improved workspace UI and ACP session visibility.
- Added an update settings entry on the About page.
- Polished the workspace reader, file tree, and auto-widening inspector.

### Changed

- Replaced inline description text with reusable InfoTip components across settings and pages.
- Aligned popovers, pages, and inputs with the design language; widened the workspace inspector max width to 640px.
- Simplified the workspace inspector and polished toolbar, terminal, and sidebar toggle icons.
- Split the inspector into a left navigation pane and a right preview pane, and trimmed verbose hint copy.
- Rewrote the design language documentation to focus on aesthetics over implementation details.
- Adjusted the `/compact` and `/summary` commands.

### Fixed

- Waited for the terminal to be ready before sending markdown commands.
- Hid internal preview URLs and matched ACP project paths case-insensitively.
- Improved ACP session persistence and recovery.
- Hid the splitter and right pane when no preview tab is open, and fixed the sidebar browser preview with a new tool-card preview entry.

### Released

- Prepared `@shawnstack/quickforge@1.5.0` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.5.0.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.5.0.tgz
  ```

## [1.4.1] - 2026-06-18

### Added

- Unified `/plan` command selection with plan mode and allowed Explore subagents to run read-only commands during repository research.
- Added workspace browser preview support.
- Added a redesigned MCP configuration UI with form and JSON editing modes.
- Improved project command settings with multi-project support, command previews, and unified help popovers.

### Changed

- Improved context usage handling across server persistence, auto-compaction, chat utilities, and frontend usage display.
- Prioritized Explore for repository discovery guidance.
- Improved MCP tool call display.

### Fixed

- Preserved plan mode when sending prompts.

### Released

- Prepared `@shawnstack/quickforge@1.4.1` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.4.1.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.4.1.tgz
  ```

## [1.4.0] - 2026-06-16

### Changed

- Improved agent state recovery with an SSE-first recovery path.
- Reduced avoidable persistence, context-estimation, code-block decoding, initial bundle, render, and filesystem overhead for better responsiveness.
- Lazy-loaded heavy frontend modules and coalesced chat decoration work.

### Fixed

- Improved app error handling and resilience.
- Preserved aborted task status.
- Clarified task toast status presentation.

### Released

- Prepared `@shawnstack/quickforge@1.4.0` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.4.0.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.4.0.tgz
  ```

## [1.3.30] - 2026-06-15

### Added

- Added a rollback confirmation popover to reduce accidental conversation rollbacks.
- Allowed subagents to assist read-only research while using plan mode.

### Changed

- Improved chat process detail folding and streaming decoration behavior so intermediate process content stays collapsed and less distracting.
- Improved app error handling.
- Added a documented UX improvements plan.

### Fixed

- Kept message action controls below chat message bubbles.
- Hid mutating actions in read-only shared chats.
- Deferred process folding until streaming completes to avoid flicker and unstable intermediate UI states.
- Preserved streaming response text while stabilizing tool-call/process-detail folding.

### Released

- Prepared `@shawnstack/quickforge@1.3.30` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.3.30.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.30.tgz
  ```

## [1.3.29] - 2026-06-08

### Changed

- Normalized Agent Skill names case-insensitively so uppercase names such as `SDD` are recognized from `SKILL.md`, `skill.json`, saved selections, and skill tool calls while preserving lowercase canonical names internally.
- Documented the Agent Skills name normalization behavior in the server wiki.

### Released

- Prepared `@shawnstack/quickforge@1.3.29` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.3.29.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.29.tgz
  ```

## [1.3.28] - 2026-06-05

### Fixed

- Included bundled plugins in both runtime and offline package builds.
- Improved project deletion confirmation menu behavior.
- Improved slash command suggestions.
- Corrected the composer image paste model display.

### Released

- Prepared `@shawnstack/quickforge@1.3.28` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.3.28.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.28.tgz
  ```

## [1.3.27] - 2026-06-04

### Fixed

- Corrected the project Commands settings example to show `.opencode/commands` without the invalid singular `.opencode/command` entry.

### Released

- Prepared `@shawnstack/quickforge@1.3.27` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.3.27.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.27.tgz
  ```

## [1.3.26] - 2026-06-04

### Added

- Added the Agent plugin system with bundled document, presentation, and spreadsheet capability plugins.
- Added composer plus-menu capability suggestions and the `/review` slash command.
- Added Claude/opencode-compatible custom instruction, skills, and command discovery paths.
- Added plugin management UI details and plugin capability documentation.

### Changed

- Improved plugin details display, composer capability discovery, chat panel decoration, and custom command discovery precedence.
- Updated Agent Skills and project command documentation to describe compatible Claude/opencode directories.
- Removed unused legacy reasoning-content cache code.

### Fixed

- Restored the assistant waiting dots animation after page refresh.

### Released

- Prepared `@shawnstack/quickforge@1.3.26` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.3.26.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.26.tgz
  ```

## [1.3.25] - 2026-06-03

### Added

- Added the `/review` command for pre-commit self-review of pending code changes without editing files.
- Added Vitest-based server utility and tool definition coverage.
- Added first-use guide and assistant waiting bubble improvements.

### Changed

- Migrated Pi packages to the `@earendil-works` scope.
- Split large agent manager and app modules while cleaning obsolete type fields.
- Improved sidebar session deletion flow, chat waiting indicators, and scoped session metadata updates.

### Fixed

- Resolved high-priority memory leak, race condition, performance, and security issues.
- Fixed MCP tool name helper imports.
- Smoothed session deletion animation behavior.

### Released

- Prepared `@shawnstack/quickforge@1.3.25` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.3.25.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.25.tgz
  ```

## [1.3.24] - 2026-06-02

### Added

- Added the `/plan` command to generate implementation plans before execution.
- Added terminal execution for markdown shell code blocks and workspace path resolution support.
- Added chat/project navigation improvements including git branch display, project drag-and-drop reordering, and collapse/expand-all controls.

### Changed

- Enhanced terminal dock behavior, workspace APIs, chat panel decoration, layout, and context-usage display.
- Improved model selector open performance and model option defaults.
- Refined terminal shell selection behavior.

### Fixed

- Used the server-side continue endpoint for in-place retry instead of creating a new conversation turn.
- Prevented message loss on request timeout or disconnect.
- Fixed confirmation Enter-key handling, task completion toast placement, and the missing `DefaultOptions` model settings tab.

### Released

- Prepared `@shawnstack/quickforge@1.3.24` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.3.24.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.24.tgz
  ```

## [1.3.23] - 2026-06-01

### Changed

- Kept the `package-offline` npm publishing path while removing bundled runtime dependencies from the generated package.
- Updated patch release guidance and automation to pack `package-offline` without installing `node_modules`, avoiding npm/cnpm package size sync limits.
- Clarified release documentation for the offline release tarball dependency behavior.

### Released

- Prepared `@shawnstack/quickforge@1.3.23` for npm publishing with the `latest` tag.
- Built offline release tarball: `package-offline/shawnstack-quickforge-1.3.23.tgz`.
- The offline release tarball contains QuickForge runtime files and installs npm dependencies from the registry:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.23.tgz
  ```

## [1.3.22] - 2026-06-01

### Added

- Added custom agent profiles with AI fill support.
- Added per-task scheduled execution mode for scheduled tasks.
- Added conversation pinning and header actions.

### Changed

- Improved sidebar conversation list timestamps.
- Updated scheduled task prompts and font size settings.
- Updated bug triage documentation and related server/frontend wiki coverage.

### Fixed

- Closed the scheduled task menu when interacting outside of it.
- Hardened deferred agent cleanup.
- Prevented sent chat drafts from reappearing.

### Released

- Prepared `@shawnstack/quickforge@1.3.22` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.22.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.22.tgz
  ```

## [1.3.21] - 2026-05-28

### Changed

- Updated patch release guidance to avoid the automated preparation script by default on Windows workspaces.

### Fixed

- Improved mobile message action spacing and touch behavior.
- Show zero context usage for empty chats.

### Released

- Prepared `@shawnstack/quickforge@1.3.21` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.21.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.21.tgz
  ```

## [1.3.20] - 2026-05-27

### Changed

- Increased built-in `general` and `explore` subagent tool-call budgets to 300.

### Released

- Prepared `@shawnstack/quickforge@1.3.20` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.20.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.20.tgz
  ```

## [1.3.19] - 2026-05-27

### Added

- Added subagent support and streamed subagent traces in chat.

### Changed

- Improved project task prompt guidance, search tool visibility, workspace authorization styling, and subagent timeout behavior.
- Updated Pi dependencies and DeepSeek thinking-level model configuration.

### Fixed

- Fixed context usage accounting, compact summary notices, collapsed subagent tool-call display, and chat decoration for subagent traces.

### Released

- Prepared `@shawnstack/quickforge@1.3.19` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.19.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.19.tgz
  ```

## [1.3.18] - 2026-05-26

### Changed

- Enhanced `run_command` for long-running tests with configurable timeouts, stdout/stderr previews capped at the last 200 lines and 10,000 shared characters, truncation metadata, duration metadata, and full command log files.
- Updated the server tools wiki for the long-running command output behavior.

### Released

- Prepared `@shawnstack/quickforge@1.3.18` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.18.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.18.tgz
  ```

## [1.3.17] - 2026-05-26

### Added

- Show compact summary in chat.
- Improve context compaction feedback.

### Changed

- Refine tool terminate button style.
- Fix live tool elapsed time updates.
- Polish composer stop button style.

### Fixed

- Preserve compacted context tail.
- Use real usage for auto compact trigger.

### Released

- Prepared `@shawnstack/quickforge@1.3.17` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.17.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.17.tgz
  ```

## [1.3.16] - 2026-05-25

### Changed

- Add icon usage design rules.
- Add patch release preparation script.
- Included working tree updates in `docs/wiki/server/tools/README.md`, `docs/wiki/src/lib/README.md`, `server/tools/definitions.mjs`, `server/tools/index.mjs`, `src/components/chat/panel-decoration.ts`, `src/lib/local-tools.ts`.

### Released

- Prepared `@shawnstack/quickforge@1.3.16` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.16.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.16.tgz
  ```

## [1.3.15] - 2026-05-25

### Added

- Added an approval step before automatic conversation compaction replaces the current context.
- Added a running `run_command` terminate control in tool cards, backed by server-side command abort handling.

### Changed

- Increased the default `run_command` timeout to 10 minutes and documented the behavior in the code wiki.

### Fixed

- Fixed `edit_file` matching so exact edits tolerate workspace line-ending differences.

### Released

- Prepared `@shawnstack/quickforge@1.3.15` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.15.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.15.tgz
  ```

## [1.3.14] - 2026-05-25

### Added

- Added automatic conversation context compaction when model context usage crosses the configured threshold.
- Added auto-compaction settings for enabling the feature, choosing the trigger threshold, and controlling recent-turn retention.

### Changed

- Updated the server wiki documentation for automatic context compaction behavior.

### Released

- Prepared `@shawnstack/quickforge@1.3.14` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.14.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.14.tgz
  ```

## [1.3.13] - 2026-05-25

### Added

- Added PWA assets and service worker registration for installable app support.
- Added a Markdown workspace reader and improved workspace inspector actions.

### Changed

- Aligned terminal styling with the application theme.
- Improved workspace inspector behavior and documentation.

### Fixed

- Fixed thinking-only process duration so it remains frozen after completion.

### Released

- Prepared `@shawnstack/quickforge@1.3.13` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.13.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.13.tgz
  ```

## [1.3.12] - 2026-05-22

### Added

- Added a fullscreen toggle for the terminal dock.
- Added API key visibility toggles in provider configuration fields.

### Released

- Prepared `@shawnstack/quickforge@1.3.12` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.12.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.12.tgz
  ```

## [1.3.11] - 2026-05-21

### Changed

- Reissued the `1.3.10` release contents as `1.3.11` after the `1.3.10` npm package was published from the wrong directory.
- No runtime source changes were introduced since `v1.3.10`.

### Released

- Prepared `@shawnstack/quickforge@1.3.11` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.11.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.11.tgz
  ```

## [1.3.10] - 2026-05-21

### Added

- Added configurable terminal shell selection with project-level shell profiles.
- Added terminal shell profile support across server APIs, terminal sessions, settings UI, and localized copy.

### Changed

- Updated the sidebar toggle icon styling.
- Updated code wiki documentation for terminal shell profile behavior.

### Released

- Prepared `@shawnstack/quickforge@1.3.10` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.10.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.10.tgz
  ```

## [1.3.9] - 2026-05-21

### Changed

- Reduced the offline installation tarball by moving frontend-only Monaco and xterm packages to development dependencies.
- Kept `node-pty` optional and out of the bundled offline tarball to avoid packaging large platform PTY binaries.
- Gracefully disable the built-in terminal panel when optional PTY support is unavailable after an offline install.
- Updated release and script documentation for the leaner offline package behavior.

### Released

- Prepared `@shawnstack/quickforge@1.3.9` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.9.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.9.tgz
  ```

## [1.3.8] - 2026-05-21

### Added

- Added workspace inspector APIs and UI for browsing project files, viewing file contents, and reviewing workspace changes.
- Added a multi-session terminal dock backed by server-side terminal management.

### Changed

- Improved workspace inspector layout and separated the workspace column from the main chat area.
- Updated the code wiki for the new workspace and terminal modules.

### Fixed

- Fixed workspace column layout separation for a cleaner project workspace view.

### Released

- Prepared `@shawnstack/quickforge@1.3.8` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.8.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.8.tgz
  ```

## [1.3.7] - 2026-05-21

### Added

- Added collapsed AI processing detail panels with decorative visual treatment.

### Changed

- Polished chat tool call icons and processing detail completion behavior.
- Removed MCP server description copy from the server management dialog.

### Fixed

- Fold processing details after completion and preserve finalized collapsed processing state.

### Released

- Prepared `@shawnstack/quickforge@1.3.7` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.7.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.7.tgz
  ```

## [1.3.6] - 2026-05-20

### Changed

- Prepared a patch maintenance release after `v1.3.5`.
- No runtime source changes were introduced since `v1.3.5`.

### Released

- Prepared `@shawnstack/quickforge@1.3.6` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.6.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.6.tgz
  ```

## [1.3.5] - 2026-05-20

### Added

- Added opt-in full AI HTTP request/response tracing with independent `ai-http-YYYY-MM-DD.jsonl` logs.
- Captured AI request URL, method, headers, body, response status, headers, body, duration, session, provider, API, model, and request purpose for local diagnostics.
- Covered both normal chat requests and conversation compaction requests.

### Changed

- Documented the `QUICKFORGE_AI_HTTP_LOG` diagnostic switch and related sensitive-log handling guidance.

### Released

- Prepared `@shawnstack/quickforge@1.3.5` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.5.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.5.tgz
  ```

## [1.3.4] - 2026-05-20

### Changed

- Prepared a patch maintenance release after temporary custom command verification and cleanup.
- No runtime source changes were introduced since `v1.3.3`.

### Released

- Prepared `@shawnstack/quickforge@1.3.4` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.4.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.4.tgz
  ```

## [1.3.3] - 2026-05-20

### Changed

- Optimized offline package publishing to keep `@vscode/ripgrep` optional and platform-neutral.
- Added offline package pruning to reduce bundled tarball size.
- Updated release runbook and script wiki documentation for offline packaging behavior.

### Released

- Prepared `@shawnstack/quickforge@1.3.3` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.3.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.3.tgz
  ```

## [1.3.2] - 2026-05-20

### Added

- Added global MCP server integration with configuration, registry, API routes, and UI management.

### Changed

- Enhanced the bilingual README for clearer feature, install, and safety documentation.
- Refined MCP server list actions for a cleaner management experience.

### Released

- Prepared `@shawnstack/quickforge@1.3.2` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.2.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.2.tgz
  ```

## [1.3.1] - 2026-05-19

### Added

- Added configurable per-project command directories and a project command settings tab.
- Enhanced workspace file tools for richer file operations.

### Changed

- Removed replace-in-files tool references and handling from documentation, prompts, and tool registration.
- Updated wiki documentation for the current project structure.

### Fixed

- Improved session YOLO approval handling.
- Fixed output and approval diff rendering with preserved line styling and inline colors.
- Unified rollback confirmation dialog behavior.

### Released

- Prepared `@shawnstack/quickforge@1.3.1` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.1.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.1.tgz
  ```

## [1.3.0] - 2026-05-15

### Changed

- Updated project and base agent instructions to emphasize minimal, style-matching coding changes and Chinese project guidance.
- Refreshed the code wiki and project handoff documentation.

### Fixed

- Fixed `qf update` to install the latest published package version.
- Fixed LAN shared conversation asset resolution and open-share password handling.
- Fixed release packaging scripts to skip optional package entries that are not present in the workspace.

### Released

- Prepared `@shawnstack/quickforge@1.3.0` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.3.0.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.3.0.tgz
  ```

## [1.2.9] - 2026-05-14

### Added

- Added CLI version commands: `qf --version`, `qf -v`, and `qf version`.
- Added CLI update check commands: `qf check-update` and `qf update`, which check npm for newer versions without auto-installing.

### Released

- Prepared `@shawnstack/quickforge@1.2.9` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.2.9.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.2.9.tgz
  ```

## [1.2.8] - 2026-05-14

### Fixed

- Fixed LAN shared conversation pages failing to load bundled JavaScript assets from remote devices.
- Prevented missing static asset requests from falling back to `index.html`, making stale build artifacts surface as 404s instead of module MIME errors.

### Released

- Prepared `@shawnstack/quickforge@1.2.8` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.2.8.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.2.8.tgz
  ```

## [1.2.7] - 2026-05-13

### Fixed

- Added clipboard polyfill for non-secure HTTP contexts.

### Changed

- Improved `run_command` abort support and message state handling.

### Released

- Prepared `@shawnstack/quickforge@1.2.7` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.2.7.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.2.7.tgz
  ```

## [1.2.6] - 2026-05-13

### Added

- Added tool execution timing display for local tool calls.
- Added the patch release runbook for repeatable small-version releases.

### Changed

- Improved the file edit fallback prompt.
- Hid chat token usage from the chat UI.

### Released

- Prepared `@shawnstack/quickforge@1.2.6` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.2.6.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.2.6.tgz
  ```

## [1.2.5] - 2026-05-13

### Added

- Added password-protected LAN access for shared local sessions.
- Added tool display preferences.
- Added real-time streaming updates for tool execution.

### Changed

- Improved backup restore controls.
- Moved project delete into the overflow menu.

### Fixed

- Isolated restored composer drafts by session.

### Released

- Prepared `@shawnstack/quickforge@1.2.5` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.2.5.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.2.5.tgz
  ```

## [1.2.4] - 2026-05-12

### Fixed

- Fixed startup opening behavior to use localhost correctly.
- Fixed project sessions loading when a project is expanded.
- Fixed restored draft handling to prevent consumed drafts from reappearing.

### Released

- Prepared `@shawnstack/quickforge@1.2.4` for npm publishing with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.2.4.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.2.4.tgz
  ```

## [1.2.3] - 2026-05-12

### Released

- Published `@shawnstack/quickforge@1.2.3` to npm with the `latest` tag.
- Built offline installation tarball: `package-offline/shawnstack-quickforge-1.2.3.tgz`.
- The offline tarball bundles runtime dependencies and can be installed with:

  ```bash
  npm install -g ./package-offline/shawnstack-quickforge-1.2.3.tgz
  ```

### Changed

- Improved non-YOLO tool approval and per-project YOLO mode handling.
- Improved task history, rollback handling, scheduled task drafts, and scheduled task display.
- Fixed initial chat panel decoration timing after Lit render.
- Synced rollback state to the server to prevent client/server state drift.

## [1.0.0] - 2025-04-29

### Added

- Initial release of QuickForge (速构).
- ChatGPT-like chat UI with conversation list, streaming, and model settings.
- Local Node.js server for file-based JSON storage (`~/.quickforge/storage/`).
- YOLO mode with local workspace tools: `list_dir`, `read_file`, `grep_files`, `write_file`, `edit_file`, `run_command`.
- Custom provider support for OpenAI-compatible and Anthropic Messages APIs.
- Default LiteLLM proxy profile (`anthropic/claude-sonnet-4`).
- Automatic migration from legacy FastCode data directories.
- Browser IndexedDB import on first run.
- CLI entry point (`bin/quickforge.mjs`) with `quickforge` and `qf` commands.
