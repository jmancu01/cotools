import { createGateway } from "ai";
import { agent } from "../cloud/agent";

// Never accept a provider, model, upstream URL or system prompt from Chrome.
export async function POST(request: Request) {
  const apiKey = process.env.AI_GATEWAY_API_KEY;
  const token = process.env.TANSY_CLOUD_TOKEN;
  const model =
    apiKey && token !== apiKey
      ? createGateway({ apiKey })(
          process.env.TANSY_CLOUD_MODEL || "openai/gpt-5-mini",
        )
      : undefined;
  return agent(request, token, model);
}
