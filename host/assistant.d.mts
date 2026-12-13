import type {
  AssistantEvent,
  AssistantRequest,
  Provider,
} from "../shared/protocol";

export function agentEnv(account: string): NodeJS.ProcessEnv;
export function approve(id: string, allow: boolean): void;
export function assist(
  request: AssistantRequest,
  binaries: Record<Provider, string | undefined>,
  emit: (event: AssistantEvent) => void,
  signal: AbortSignal,
): Promise<unknown>;
