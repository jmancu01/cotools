// The parts of Vercel's AI SDK the extension uses. `pnpm build` bundles this into extension/vendor/ai-sdk.js.
export { AbstractChat, DefaultChatTransport, streamText, toUIMessageStream, isToolUIPart } from 'ai';
export { createAnthropic } from '@ai-sdk/anthropic';
export { createOpenAICompatible } from '@ai-sdk/openai-compatible';
