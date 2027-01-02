<p align="center">
  <img src="build/icon.png" alt="IUMAN logo" width="180" height="180">
</p>

<h1 align="center">IUMAN</h1>

<p align="center"><strong>Local intelligence. Human control.</strong></p>

IUMAN is a local-first agentic IDE for Apple Silicon. It combines Monaco, workspace-aware AI tools, a persistent terminal, browser and writing modes, automatic model routing, and local inference without mandatory cloud accounts or API keys.

## Highlights

- 100% local inference through Ollama, llama.cpp, or another OpenAI-compatible server
- Monaco editor with multi-file state, save shortcuts, and workspace context
- Agent tools for file access, shell commands, GitHub, and web content
- Explicit diff review before agent and generated file writes
- Persistent per-workspace checkpoints with one-click **Undo** for the latest IUMAN change
- Spec-driven development with Requirements → Design → Tasks → Execution
- Workspace Steering with always, file-match, and manual context inclusion
- MCP v2 client with explicit trust, stdio/Streamable HTTP, dynamic tools, resources, and prompts
- Trusted workspace Hooks for agent, tool, file, and Spec task events
- Trusted Skills and isolated read-only Sub-agents with adaptive local model routing
- Automatic post-task tests and independent review verdicts
- Git changes, diffs, branches, commits, and workspace Problems panel
- Incremental local code-aware workspace index and conceptual Search panel
- Coding attachments for source files, text PDFs, scanned PDFs with local OCR, DOCX, spreadsheets, images, and pasted screenshots
- Persistent per-conversation attachments and a Context Inspector for Coding agent tasks
- Automatic GitHub release checks with an in-app **Upgrade** button, verified download, install, and restart
- Persistent terminal sessions with live output
- Coding, Browser, and Writing modes
- Background Writing generation with TXT, Markdown, and Word-compatible DOC export
- Session restoration for workspace, open files, unsaved edits, browser URL, drafts, and panel sizes
- Branded IUMAN application icon, startup splash, and title-bar identity sourced from `build/icon.png`
- Live model name, generation status, tokens per second, and total task time
- Automatic model routing with adaptive performance statistics
- Optimized Qwen4-35B-A3B support for 16 GB M2 Pro systems through llama.cpp lazy loading

## Download

Download the latest Apple Silicon build from [GitHub Releases](https://github.com/willmartAQE/IUMAN/releases/latest):

- **DMG** — standard macOS installer
- **ZIP** — portable `.app` archive

The current build is ad-hoc signed but not Apple-notarized. On first launch, use **Control-click → Open**. If macOS still reports the app as damaged after copying it to `/Applications`, run:

```bash
xattr -dr com.apple.quarantine /Applications/IUMAN.app
```

### npm launcher

The `iuman` package on npm is a lightweight launcher for the desktop application. It does not embed Electron, local models, or the macOS app bundle.

```bash
npm install --global iuman
iuman
```

Install `IUMAN.app` from GitHub Releases first. The launcher opens `/Applications/IUMAN.app`, `~/Applications/IUMAN.app`, or the bundle specified by `IUMAN_APP_PATH`. Run `iuman --download` to open the official release page.

## Requirements

- macOS on Apple Silicon
- 16 GB unified memory minimum
- Node.js 20 or later
- Ollama for lightweight local models
- Optional llama.cpp backend for Qwen4 and local GGUF models

## Quick Start

```bash
npm install
npm run dev
```

Validation and production build:

```bash
npm run typecheck
npm run build
npm run build:mac
```

`npm run build:mac` creates ARM64 DMG and ZIP artifacts under `dist/`.

## Local Workspace Index
IUMAN maintains an incremental, local code-aware index under `.iuman/index/workspace-index.json`. It chunks source and documentation files with line ranges, splits camelCase and snake_case symbols, applies local BM25-style scoring and programming synonym expansion, and never sends index data to a cloud service.

The right-panel **Search** tab supports conceptual queries, displays ranked source excerpts and matched terms, and opens Monaco at the selected line. The Coding agent automatically receives the highest-ranked local excerpts for each task and can call `semantic_search` for additional context. Trusted read-only Sub-agents and the Review Agent can use the same index.

The index updates only changed files, watches the workspace on macOS, and excludes `.git`, `.iuman`, dependencies, build output, caches, binary files, private keys, certificates, and common secret configuration files such as `.env`. Safety limits cap indexed files, source size, and total workspace bytes.

## Git and Problems
The right panel now contains **Terminal**, **Git**, and **Problems** tabs.

The Git tab shows the active branch, upstream divergence, staged and unstaged files, text diffs, recent commits, branches, and remotes. It supports per-file stage/unstage, commits, branch creation/switching, fast-forward pull, push, and checkpoint-backed discard. Destructive operations and network actions require confirmation.

The Problems tab runs workspace `typecheck`, `lint`, `test`, or `build` scripts only when requested. TypeScript, ESLint, test, and generic command failures are normalized into clickable diagnostics. Clicking a file diagnostic opens Monaco at its line and column. **Explain** and **Fix** send the diagnostic to Coding; **Create Spec** creates a persistent remediation workflow.

## Coding Attachments, OCR, and Context Inspector
Use the paperclip in Coding to attach up to ten files, or paste screenshots directly into the chat input. IUMAN extracts local context from source/text files, JSON/YAML, logs, CSV, PDF, DOCX, XLS/XLSX, and other supported formats. Binary files remain metadata-only.

Images are previewed locally and analyzed with an installed vision-capable Ollama model, preferring `gemma3:4b`. Image analysis transcribes visible text and error messages, then describes UI state, layouts, diagrams, and visual defects before the Coding router switches back to the appropriate coding model.

PDFs are labeled page by page. On Apple Silicon, a packaged ARM64 helper uses PDFKit for native text and Apple Vision for pages with fewer than 80 native text characters. OCR runs entirely on the Mac in English and Italian, and the extracted context records native/OCR page counts plus average recognition confidence where available. The generic `attachment_info`, `read_attachment_page`, `read_attachment`, and `search_attachment` tools let the agent verify page coverage and retrieve complete source text without Python, cloud OCR, or document-specific parsers. OCR quality still depends on scan resolution, rotation, handwriting, and source image quality.

Submitted attachments are stored locally under `~/.iuman/attachments` with owner-only file permissions; IUMAN does not add separate application-level encryption. Each conversation retains up to 20 attachments. Saved attachment chips can be reused in later messages or deleted from the conversation. Active message attachments clear after sending while saved copies remain available.

After a Coding task starts, the collapsible **Context Inspector** shows the selected model, Steering and Skill IDs, indexed workspace paths and line ranges, attachment IDs and PDF page counts, Hook context size, estimated prompt characters/tokens, and truncation flags. Workspace excerpts and attachment text are treated as untrusted data. For large generic CSV, JSON, or text extraction, IUMAN builds the output incrementally in memory and presents one final Diff Review before saving. Up to four images and 50 MB total attachments are accepted per message; model context is capped and loaded on demand.

## Automatic Updates
IUMAN checks the latest stable GitHub release at startup, when the app regains focus after five minutes, and every fifteen minutes while running. When a newer version is available, an **Upgrade to x.y.z** button appears beside the IUMAN logo in the title bar. Clicking it:

1. downloads the Apple Silicon ZIP from the official IUMAN GitHub release;
2. verifies its published SHA-256 checksum, bundle identifier, version, and macOS code seal;
3. replaces the current app and restarts IUMAN.

macOS may request administrator approval when IUMAN is installed in a protected `/Applications` directory. Automatic installation is refused when the app runs from a DMG or an App Translocation path.

Version `0.1.1` predates the updater, so it must be upgraded manually once. Automatic upgrades work from `0.1.2` onward.

Release maintainers must publish all three matching assets:

```text
IUMAN-x.y.z-arm64.dmg
IUMAN-x.y.z-arm64-mac.zip
SHA256SUMS-vx.y.z.txt
```

Create the checksum manifest after packaging with:

```bash
npm run release:checksums
```

## Recommended Models for 16 GB

| Task | Recommended model | Backend |
|---|---|---|
| Rich UI planning and complex review | Qwen4-35B-A3B UD-IQ2_XXS | llama.cpp |
| HTML, CSS, JavaScript, and general coding | Qwen 2.5 Coder 7B | Ollama |
| Fast coding | Qwen 2.5 Coder 3B | Ollama |
| Writing | Gemma 3 4B | Ollama |
| Fast tools and short tasks | Llama 3.2 3B | Ollama |

## Automatic Model Routing

IUMAN supports four routing profiles:

- **Auto** — selects the best model for each task and phase
- **Fast** — prefers 3B models
- **Quality** — prefers Qwen4 for complex reasoning and rich UI work
- **Fixed** — always uses the manually selected model

The router keeps one large model resident at a time, verifies unload operations, and can switch models between planning, tool execution, coding, and review phases. It stores local performance statistics under:

```text
~/.iuman/model-performance.json
```

Observed speed, reliability, and duration are available under **Settings → Advanced**.

## Qwen4 on M2 Pro 16 GB

IUMAN supports the verified Unsloth `Qwen4-35B-A3B-UD-IQ2_XXS` two-shard GGUF with:

```text
--load-mode mmap
--lazy-mode on
-ot per_layer_token_embd=CPU
-ngl 35
-c 8192
-np 1
-fa on
-ctk q8_0
-ctv q8_0
--spec-type draft-mtp
--spec-draft-n-max 2
```

The model is stored under `~/.iuman/models/`. IUMAN verifies both shard sizes and SHA-256 hashes before enabling startup.

## Writing Mode

Writing generation streams directly into the upper editor and continues while switching to Coding or Browser mode. The Writing command bar includes a visible **Stop writing** control that preserves partial output, while the document toolbar can copy the complete generated text with one click. Long-form requests allow up to 4096 output tokens per generation. Generated text can be edited and exported as:

- Markdown (`.md`)
- Plain text (`.txt`)
- Microsoft Word 97–2003 (`.doc`, converted through macOS `textutil`)

## Spec-Driven Development
The **Specs** mode turns a feature request into an approved, resumable implementation plan:

1. generate and edit measurable requirements;
2. approve an architecture and test design;
3. generate ordered implementation tasks;
4. execute one task or all pending tasks with local model routing;
5. review every file write, retain a checkpoint per task, and roll back an individual task when needed.

Specs are stored with the workspace and survive restarts:

```text
.iuman/specs/<spec-name>/
├── requirements.md
├── design.md
├── tasks.md
├── state.json
└── state.log
```

`state.log` is append-only and hash-chained. Every approval and task transition is journaled before `state.json` is replaced. If `state.json` is missing or corrupt, IUMAN rebuilds it from the last valid journal entry.

`state.json` records `last_valid_checkpoint`, which points to the latest successfully completed task checkpoint. Interrupted tasks restart in the `paused` state with their execution context and checkpoint chain intact. IUMAN then offers **Restore checkpoint** or **Keep current state** before execution continues.

Task execution retains live model/tool output, requires the existing confirmation dialogs for writes and commands, refreshes Monaco and the file tree, and records `pending`, `in progress`, `paused`, `completed`, or `failed` state in `state.json`.

## Workspace Steering
Open **Specs → Steering** to create persistent project instructions under:

```text
.iuman/steering/
├── product.md
├── tech.md
└── structure.md
```

Steering files use Markdown with frontmatter and support three inclusion modes:

- **Always** — included in every coding, Specs, and website-generation prompt.
- **File match** — included when an active or referenced file matches one of the configured glob patterns.
- **Manual** — included only when the prompt references `@steering:<name>`.

IUMAN can generate initial Product, Technology, and Project Structure files from the workspace README, `package.json`, scripts, dependencies, and directory tree. The Steering editor includes a context preview showing exactly which files will be injected and why. Context is capped before it reaches the local model to preserve generation capacity.

## Extension Setup Wizard
Settings now includes visual setup flows for MCP and Skills:

- **Add MCP Server** builds stdio or Streamable HTTP entries without hand-editing JSON.
- **Create local Git/Workspace Starter Pack** generates a dependency-free MCP server under `.iuman/mcp-servers/` with read-only Git status, diff, log, package scripts, and workspace diagnostics tools.
- **Create Skill** offers Code Review, Test Writer, Documentation, Security Audit, Release Safety, and UI/UX Review templates with editable triggers, globs, and instructions.
- **Import setup / Export setup** shares MCP, Hooks, Skills, Agents, validation, and Steering as one JSON bundle.

Exports replace literal MCP headers and environment values with `${env:...}` placeholders before writing the bundle. Imports create a private backup under `.iuman/setup-import-backup-*.json`, replace workspace extension configuration, and revoke all imported trust so every command and instruction must be reviewed again.

## Model Context Protocol (MCP)
IUMAN includes the official MCP TypeScript v2 client and supports:

- local `stdio` servers launched without a shell;
- Streamable HTTP servers over HTTPS, with localhost HTTP allowed for development;
- tools, resource discovery, and prompt discovery;
- workspace configuration in `.iuman/mcp.json`;
- optional user defaults in `~/.iuman/mcp.json`, overridden by workspace entries with the same name.

Configure and monitor servers under **Settings → MCP**. Workspace servers never start until the user reviews the exact command or URL and chooses **Trust & connect**. Trust is stored as a hash in `~/.iuman/mcp-trust.json`; changing a server command, arguments, URL, headers, or environment invalidates approval. Previously trusted servers reconnect automatically when their workspace opens.

Example local configuration:

```json
{
  "mcpServers": {
    "local-tools": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/tools/mcp-server.mjs"],
      "enabled": true
    }
  }
}
```

Use `${env:VARIABLE}` for credentials instead of storing secret values in the config. Non-local HTTP servers require HTTPS and `allowRemote: true`. Every MCP tool invocation still displays a confirmation dialog, tool arguments are not written to logs, binary MCP output is omitted from model context, and text results are capped before being returned to the local model.

## Workspace Hooks
Configure event automation under **Settings → Hooks**. Hooks can be stored in `.iuman/hooks.json` for a workspace or `~/.iuman/hooks.json` for user defaults. Workspace hooks override user hooks with the same ID.

Supported events:

```text
workspaceOpen
beforeAgentTask / afterAgentTask
beforeTool / afterTool
beforeFileWrite / afterFileWrite
specTaskStart / specTaskComplete
```

Two hook types are available:

- **prompt** — injects trusted, persistent context into an agent or Spec task;
- **command** — runs `/bin/sh -c` in the workspace with event data provided as JSON on stdin.

Command hooks receive `IUMAN_HOOK_EVENT`, `IUMAN_HOOK_ID`, and `IUMAN_WORKSPACE`. A non-zero exit code, timeout, or `{"decision":"deny"}` response blocks `before*` and `specTaskStart` events. Set `injectOutput: true` to return a successful command’s text or JSON `context` field to the local model.

Every workspace hook requires explicit trust. Trust is tied to a SHA-256 hash in `~/.iuman/hooks-trust.json`, so changing its event, command, prompt, timeout, pattern, or output policy revokes approval. Runs are recorded locally in `~/.iuman/hook-runs.jsonl`. Hook commands receive a limited environment and never receive event data through shell interpolation. Commands executed inside the agent lifecycle are covered by the active task checkpoint.

## Agent Skills and Sub-agents
Manage trusted extensions under **Settings → Agents**.

Skills live in `.iuman/skills/<id>/SKILL.md` and can activate automatically from prompt triggers or matching file globs, or manually through `@skill:<id>`. Active Skill instructions are capped and injected into the local agent system context alongside Steering.

Sub-agents are configured in `.iuman/agents.json`. Each trusted sub-agent appears to the parent model as a `delegate__<id>` tool. A delegated run receives fresh conversation state, a specialized system prompt, its requested routing profile, and only the configured read-only tools (`read_file`, `list_directory`, `search_code`, `web_fetch`, and `github_fetch`). Sub-agents cannot write files, run shell commands, call MCP tools, trigger Hooks, or delegate recursively. Their result returns to the parent agent as tool data.

Both Skills and Sub-agents support optional user defaults under `~/.iuman/skills/` and `~/.iuman/agents.json`; workspace entries override matching IDs. Workspace extensions require explicit trust tied to their full configuration hash, and changes revoke approval. Delegated runs are recorded locally in `~/.iuman/subagent-runs.jsonl`.

## Automatic Test and Review Agent
Configure automatic task validation under **Settings → Agents**. The workspace configuration is stored in `.iuman/validation.json` and remains disabled until explicitly trusted.

After a Spec task finishes successfully, IUMAN can:

1. run configured test, typecheck, or lint commands directly without shell interpolation;
2. collect bounded stdout/stderr and exit status;
3. launch an independent read-only review agent with fresh context;
4. compare the implementation against the approved requirements and design;
5. keep the task open when a required command fails or the reviewer returns `VERDICT: FAIL`.

The command list can be discovered from `package.json` scripts or edited manually. Trust is bound to the entire validation configuration in `~/.iuman/validation-trust.json`; changing a command, argument, timeout, review policy, or failure policy revokes approval. Validation results and review findings are persisted in the Spec task journal and displayed directly on each task card.

## Diff Review, Checkpoints, and Undo
Before IUMAN applies agent-generated file content, it shows a multi-file diff with additions and removals. Rejecting the dialog leaves the workspace unchanged. Approving it stores each file's previous state under:

```text
~/.iuman/checkpoints/
```

Use **Undo** in the title bar to restore the latest completed IUMAN checkpoint. Existing files return to their previous contents, and files created by that checkpoint are removed. Batch writes roll back immediately if any file fails, and IUMAN retains up to 20 checkpoints per workspace.

Before approved shell commands run, IUMAN snapshots workspace source files so changed, deleted, renamed, and newly created source files can be restored with the task checkpoint. Generated/vendor directories such as `node_modules`, `dist`, `out`, `target`, and `.git` are excluded; commands still require explicit approval.

## Security

- `contextIsolation: true`
- `nodeIntegration: false`
- sandboxed renderer
- typed `contextBridge` API exposed as `window.iuman`
- Zod validation at IPC boundaries
- workspace path validation
- approval dialogs before mutating tools
- SHA-256 verification for Qwen4 model shards
- verified PID, command, and model path before stopping an adopted llama.cpp server

## Project Structure

```text
src/
├── main/
│   ├── agent/          # Agent loop, Skills, and Sub-agent delegation
│   ├── agents/         # Trusted Skill and Sub-agent configuration
│   ├── attachments/    # Local document extraction and image analysis
│   ├── backends/       # Ollama, llama.cpp, vLLM, Hugging Face
│   ├── checkpoints/    # Diff application, snapshots, and rollback
│   ├── engine/         # Streaming inference manager
│   ├── git/            # Repository status, diffs, branches, and commits
│   ├── diagnostics/    # Typecheck, lint, test, and build problem parsing
│   ├── hooks/          # Trusted event automation and run journal
│   ├── indexing/       # Incremental local code-aware workspace search
│   ├── mcp/            # Trusted MCP clients, transports, and dynamic tools
│   ├── routing/        # Model router and adaptive statistics
│   ├── specs/          # Spec storage, generation, execution, and rollback
│   ├── steering/       # Persistent workspace guidance and context matching
│   ├── terminal/       # Persistent shell manager
│   ├── validation/     # Automatic tests and independent task review
│   ├── tools/          # Workspace, shell, web, and GitHub tools
│   ├── database.ts
│   ├── index.ts
│   └── ipc/handlers.ts
├── preload/            # Typed renderer bridge
└── renderer/           # React, Monaco, xterm, and UI panels
```

## Data Migration

On first launch, IUMAN migrates the previous application profile and local model directory to the new IUMAN paths. A compatibility link is retained so existing llama.cpp launchers and downloaded Qwen4 files continue to work.

## Offline Operation

After the required models are downloaded, core coding, writing, terminal, and workspace features run locally. Web and GitHub tools require network access only when explicitly used.

## License

MIT
