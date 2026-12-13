// This SDK produces data. Only the extension can attach it to a site or selection.
import { parsePlan, type Plan } from "../shared/tools";
export { defineTheme, type Theme, type Component } from "./theme";
export type { Action, Plan } from "../shared/tools";

export function defineTool(tool: Plan): Plan {
  return parsePlan(JSON.stringify(tool));
}
export const badge = (value: string) => ({ kind: "badge", value }) as const;
export const dismissButton = (value: string) =>
  ({ kind: "dismiss", value }) as const;
