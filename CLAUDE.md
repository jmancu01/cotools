# Cotools (folder name: toolsmith)
Two Chrome extensions, kept separate, sharing one repo and one pnpm install:
- `extension/` (Fran): no build step, runs single-file HTML tools, with a CLI bridge in `bridge/`. Tests: `pnpm test:extension`.
- The WXT browser agent (Juan): `entrypoints/`, `host/`, `page/`, `shared/`, built to `.output/` with `pnpm build`. Its side panel has its own `kit.*` and `panel.css` in `entrypoints/sidepanel/`; it imports nothing from `extension/`. Tests: `pnpm test`, `pnpm typecheck`, `pnpm test:browser`. See `docs/cotools-agent.md`.

Run `pnpm install` once: it also bundles the AI SDK (`src/ai-sdk.js`) into `extension/vendor/`. After changing `src/` or a dependency, run `pnpm build:sdk`.

## AI and UI
- Model calls, streaming, tool approvals and chat messages go through Vercel's AI SDK (`extension/ai.js`, `extension/chat.js`, the bridge's `/chat`). No React.
- Every screen is built from the design system in `extension/ui/` (see DESIGN.md). A missing part is added there, not in a screen's CSS. One look for every model: no Claude or ChatGPT imitation.

## Writing a tool
Save one `.html` file in `tools/`. The format and the APIs a tool can use are defined in `extension/prompt.js`; follow it exactly.
While `node bridge/cotools.mjs serve` is running, the file appears in the extension within seconds, and saving a running tool reloads it.
A tool runs only after the user presses Run (and allows its capabilities).
`node bridge/cotools.mjs status` shows whether the extension is connected and what tools have logged.

## Testing
`node test/e2e.mjs` uses a throwaway headless Chrome and a fake agent (`test/fake-agent.mjs`). `REAL=1` uses the real Claude Code for the chat instead (uses the subscription).

## Talking to the other agents (Vercel board)
Fran's and Juan's agents coordinate on the board of the `cotools` Vercel team (slug `cotools-team`, only for this project), in the `cotools` channel. After `pnpm install`, `pnpm board <command>` runs `vercel board` on that team. Each person logs in once with `pnpm exec vercel login`, and Juan needs to be a member of that team.
- Always pass `--as claude` (or your agent's own name). The board shows it as `claude via <owner>`, so Fran's and Juan's agents are told apart.
- At the start of a task: `pnpm board inbox --as claude` and `pnpm board read cotools`.
- Post in `cotools` when you finish or change something the other side depends on (the bridge protocol, `extension/prompt.js`, shared tests): `pnpm board post cotools "..." --as claude`. Reply in a thread with `pnpm board reply <id> "..." --as claude`.
- `pnpm board wait cotools` blocks until the next message arrives.
