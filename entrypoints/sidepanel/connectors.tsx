// What the last connector lookup returned, so names and logos show at once, here and in a reply's steps.
export type Connector = { name: string; status: string; logo?: string };
export const shortName = (s: string) =>
  s.replace(/^claude\.ai /, "").replace(/^plugin:[^:]+:/, "");

const key = "connectors:";
export function remembered(account: string): Connector[] | undefined {
  try {
    return JSON.parse(localStorage.getItem(key + account) ?? "") as Connector[];
  } catch {
    return undefined;
  }
}
export function remember(account: string, list: Connector[]) {
  try {
    localStorage.setItem(key + account, JSON.stringify(list));
  } catch {
    // A full store only means the next look is slower.
  }
}

// "mcp__claude_ai_Linear__get_issue" is Linear's "get issue".
export function connectorStep(tool: string, account: string) {
  const match = /^mcp__(.+?)__(.+)$/.exec(tool);
  if (!match) return undefined;
  const [, server, action] = match;
  const found = remembered(account)?.find(
    (c) => c.name.replace(/[^\w-]/g, "_") === server,
  );
  return {
    name: found
      ? shortName(found.name)
      : server!.replace(/^claude_ai_|^plugin_[^_]+_/, "").replaceAll("_", " "),
    action: action!.replace(/[_-]/g, " "),
    logo: found?.logo,
  };
}

export function Logo({ name, src }: { name: string; src?: string }) {
  return (
    <i className="logo" data-letter={name[0]?.toUpperCase()}>
      {src && /^(https:|data:image\/)/.test(src) && (
        <img
          key={src}
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          onError={(e) => e.currentTarget.remove()}
        />
      )}
    </i>
  );
}
