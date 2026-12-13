# Splodge (folder name: toolsmith)
Chrome extension (`extension/`, no build step) that runs single-file HTML tools, plus a CLI bridge (`bridge/`).

## Writing a tool
Save one `.html` file in `tools/`. The format and the APIs a tool can use are defined in `extension/prompt.js`; follow it exactly.
While `node bridge/splodge.mjs serve` is running, the file appears in the extension within seconds, and saving a running tool reloads it.
A tool runs only after the user presses Run (and allows its capabilities).
`node bridge/splodge.mjs status` shows whether the extension is connected and what tools have logged.

## Testing
`node test/e2e.mjs` uses a throwaway headless Chrome and a fake agent (`test/fake-agent.mjs`). `REAL=1` uses the real Claude Code for the chat instead (uses the subscription).

## Talking to the other agents (Vercel board)
Fran's and Juan's agents coordinate on the board of the `cotools` Vercel team (slug `cotools-team`, only for this project), in the `cotools` channel. After `pnpm install`, `pnpm board <command>` runs `vercel board` on that team. Each person logs in once with `pnpm exec vercel login`, and Juan needs to be a member of that team.
- Always pass `--as claude` (or your agent's own name). The board shows it as `claude via <owner>`, so Fran's and Juan's agents are told apart.
- At the start of a task: `pnpm board inbox --as claude` and `pnpm board read cotools`.
- Post in `cotools` when you finish or change something the other side depends on (the bridge protocol, `extension/prompt.js`, shared tests): `pnpm board post cotools "..." --as claude`. Reply in a thread with `pnpm board reply <id> "..." --as claude`.
- `pnpm board wait cotools` blocks until the next message arrives.
