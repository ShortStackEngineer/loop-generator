# Agent drivers

`loop-generator` decouples your definition of done from the coding agent doing the work. Swap backends with `--driver <name>` on the CLI or change `driver.uses` in the `.loop.yaml` — the checks, guards, and report format stay identical.

> [!NOTE]
> All real agent drivers are **optional** dependencies or external CLIs. You only need credentials for the backend you choose; the scripted `mock` driver runs fully offline. Keep API keys and tokens in environment variables or CLI logins — never commit secrets into `.loop.yaml` files.

<!-- id: overview -->
## Built-in drivers at a glance

| Driver | Backend | Auth / prerequisites | Trajectory fidelity |
| --- | --- | --- | --- |
| `claude-agent-sdk` | Anthropic Claude Agent SDK | `ANTHROPIC_API_KEY` (or Claude login / Bedrock / Vertex) | Fine-grained live turns & tool calls |
| `codex` | OpenAI Codex CLI (`codex exec`) | `npm install -g @openai/codex && codex login` | Post-run turns, messages & usage |
| `grok` | Grok Build CLI | `XAI_API_KEY` or `grok` interactive login | Post-parse trajectory & errors |
| `github-copilot` | GitHub Copilot CLI (`copilot`) | Interactive login or `GH_TOKEN` / `GITHUB_TOKEN` | Post-parse turn-tagged trajectory |
| `cursor` | Cursor Agent / Grok Build CLI | Sign in to `agent`, `cursor-agent`, or `cursor` | Final response, session ID & usage |
| `antigravity` | Google Antigravity CLI (`agy`) | Install `agy` and sign in once | Final response, conversation ID & usage |
| `acp` | Any ACP v1 stdio agent | Install agent CLI + `@agentclientprotocol/sdk` | Live text, tool calls & fresh-session cost |
| `opencode` | OpenCode CLI (local & hosted models) | Install `opencode` (+ LM Studio / Ollama for local) | Post-parse trajectory & errors |
| `mock` | Scripted offline driver | None (built in) | Loop-level records only |

Every driver can be verified against the behavioral conformance suite before you trust it inside a loop:

```bash
npm run loopgen -- verify-driver <driver-name>
```

Both `run` and `verify-driver` send prompts to hosted backends and may incur charges; `verify` checks the spec, preflight, and baseline without calling the model.

<!-- id: hosted -->
## Claude, Grok, and GitHub Copilot

Set credentials in your shell environment (or authenticate interactively with the CLI) before running a loop:

```bash
export ANTHROPIC_API_KEY=...  # claude-agent-sdk (or Claude login / Bedrock / Vertex)
export XAI_API_KEY=...        # grok (or run `grok` interactive login)
# github-copilot: install `copilot` and sign in once, or set GH_TOKEN / GITHUB_TOKEN
```

Example spec block for `claude-agent-sdk`:

```yaml
driver:
  uses: claude-agent-sdk
  options:
    model: claude-opus-4-8
    maxTurns: 30
    resume: true  # optional: continue session after max_turns
```

<!-- id: codex -->
## OpenAI Codex CLI

Install the Codex CLI, sign in, and try the retry loop in an isolated project copy:

```bash
npm install -g @openai/codex
codex login
npm run loopgen -- verify examples/retry/codex.loop.yaml
npm run loopgen -- run examples/retry/codex.loop.yaml
```

For CI and unattended setups, see the [Codex non-interactive authentication docs](https://developers.openai.com/codex/noninteractive/).

```yaml
driver:
  uses: codex
  options:
    reasoningEffort: high
    resume: true
```

Key options (all optional):

- **`model` / `reasoningEffort`** — default to your Codex CLI settings. Supported efforts depend on the model (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`).
- **`resume`** — starts a fresh thread each iteration unless `resume: true` and a prior thread ID is available.
- **`env`** — map of child environment overrides (empty by default). Set `CODEX_BIN` in the parent environment to point at a non-default binary.

The driver pipes prompts and evaluator feedback over stdin to `codex exec --json` with Codex's `workspace-write` sandbox enabled and the Git repository check skipped so temporary project copies work. Note that Codex's sandbox applies only to the agent turn — `loopgen` evaluator commands still run with host permissions.

<!-- id: antigravity -->
## Google Antigravity CLI

Install the [Antigravity CLI](https://antigravity.google/docs/cli/headless/), sign in once via `agy`, and confirm `agy --version` succeeds. Set `AGY_BIN` to override the executable path.

```bash
npm run loopgen -- verify examples/retry/antigravity.loop.yaml
npm run loopgen -- run examples/retry/antigravity.loop.yaml
npm run loopgen -- verify-driver antigravity
```

```yaml
driver:
  uses: antigravity
  options:
    mode: accept-edits
    effort: high
    resume: true
```

Key options:

- **`mode`** — `accept-edits` (default) allows workspace edits while keeping CLI command permissions active; `auto` uses the CLI's automatic approval policy; `plan` may leave files unchanged. A `WAITING` response blocks the loop for human input.
- **`effort` / `model`** — omit for CLI defaults. Efforts are `low`, `medium`, `high`, `xhigh`, and `max` (subject to model support).
- **`sandbox`** — set `sandbox: true` to request CLI terminal restrictions (left to CLI defaults otherwise).
- **`resume` / `env`** — `resume` defaults to `false` (enable to reuse the conversation ID); `env` overrides child environment variables.

<!-- id: cursor -->
## Cursor Agent and Grok Build (`cursor`)

Because the [Grok Build CLI transition](https://docs.grok.com/build/whats-new) means `agent` and `cursor-agent` can expose different flags on the same machine, the `cursor` driver auto-detects which CLI is installed — or lets you pin one explicitly.

```yaml
driver:
  uses: cursor
  options:
    cli: cursor-agent
    sandbox: enabled
```

```bash
npm run loopgen -- verify examples/retry/cursor.loop.yaml
npm run loopgen -- run examples/retry/cursor.loop.yaml
npm run loopgen -- verify-driver cursor
```

Key options and selection rules:

- **`cli`** — `auto` (default) probes `agent`, `cursor-agent`, then `cursor agent` via `--help` and uses the first compatible executable. Pin to `agent`, `cursor-agent`, `cursor`, or `grok` when multiple CLIs or accounts are installed. (The dedicated `grok` driver remains available with its own options.)
- **Binary overrides** — `CURSOR_AGENT_BIN` (standalone agent, takes precedence in `auto` mode), `CURSOR_BIN` (`cursor` wrapper), or `GROK_BIN` (explicit Grok selection).
- **Permissions & trust** — Grok Build receives `--cwd` and `acceptEdits` when supported; legacy Cursor receives `--workspace` and optionally `trust: true` or `approveMcps: true` (both default `false`). `force: true` enables broad tool/command approval (`--force` / `--always-approve`) — use only in a trusted, isolated environment.
- **`model` / `sandbox` / `resume` / `env`** — `sandbox` accepts `enabled` or `disabled`; `resume` defaults to `false`; `env` overrides child environment variables.

<!-- id: acp -->
## Agent Client Protocol (`acp`)

Use `acp` to drive any [ACP v1 agent](https://agentclientprotocol.com/get-started/agents) that speaks over stdio and supplies its own tools. The optional `@agentclientprotocol/sdk` installs automatically with `npm install` (if you omitted optional dependencies, run `npm install --include=optional`).

```yaml
driver:
  uses: acp
  options:
    command: opencode
    args: [acp, --pure]
    permissions: workspace-edits
```

```bash
npm run loopgen -- verify examples/retry/acp.loop.yaml
npm run loopgen -- verify-driver acp --spec examples/retry/acp.loop.yaml
npm run loopgen -- run examples/retry/acp.loop.yaml
```

Key options:

- **`command`** (required) — executable on PATH or absolute path. **`args`** defaults to `[]`; **`env`** defaults to `{}`.
- **`resume`** — defaults to `false` (each iteration spawns a fresh process). Set `resume: true` to reload the prior session when the agent supports `session/load`.
- **`permissions`** — controls how `loopgen` answers one-time permission prompts from the agent:
  - `deny` (default) declines all permission requests.
  - `workspace-edits` grants one-time edits whose reported absolute paths stay inside the workspace, rejecting shell commands, symlinks, and ambiguous paths.
  - `allow-all` grants any one-time request including shell commands — use only in an isolated environment.

> [!WARNING]
> **Trust and budgeting with ACP:** Even preflight launches `command` in the workspace to verify the protocol handshake — run only trusted specs. Permission policies apply only when an agent asks; rely on external isolation for untrusted code and `editable` for post-turn scope audits. ACP context occupancy is not token usage, and USD cost is counted only on fresh sessions (resumed sessions can repeat prior charges), so pair ACP runs with iteration and duration limits.

<!-- id: local-models -->
## Local models (LM Studio / Ollama via OpenCode)

LM Studio and Ollama are *inference servers* — they return tokens, not file edits or shell tool calls. `loop-generator` does not ship an in-tree HTTP coding agent; local models run through the `opencode` driver, which owns the tool loop and talks to your local server.

1. Install the `opencode` CLI and load a **tool-calling** model in LM Studio or Ollama. (A chat-only GGUF will reply in prose and edit nothing.)
2. Confirm model IDs match between your server (`curl http://127.0.0.1:1234/v1/models`) and OpenCode (`opencode models`). Always include the `lmstudio/` or `ollama/` prefix so OpenCode resolves the provider correctly.
3. Configure the driver block:
   ```yaml
   driver:
     uses: opencode
     options:
       model: lmstudio/qwen/qwen3-coder-next
       dangerouslySkipPermissions: true
   ```
4. Scaffold a RED target and run the example:
   ```bash
   npm run loopgen -- init-target opencode-feature
   npm run loopgen -- run examples/building-blocks/opencode-feature.loop.yaml
   ```

Preflight warns (without failing) if `model` is omitted, lacks a `provider/` prefix, or an `lmstudio/` model cannot reach `http://127.0.0.1:1234/v1/models`.

<!-- id: mock -->
## Scripted offline driver (`mock`)

The `mock` driver requires no credentials or network access and executes deterministic file edits defined in `driver.options`. Use it to test specs, CI smoke paths, check validation, and custom evaluators offline. See [`examples/retry/retry.loop.yaml`](../examples/retry/retry.loop.yaml) and [`examples/building-blocks/mock-demo.loop.yaml`](../examples/building-blocks/mock-demo.loop.yaml) for working examples.
