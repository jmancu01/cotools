import { createElement, useEffect, useState } from "react";

// The makers shown, in this order. Each has its logo in public/logos.
const MAKERS: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  spacexai: "xAI",
  meta: "Meta",
  deepseek: "DeepSeek",
  mistral: "Mistral",
  moonshotai: "Moonshot",
  zai: "Z.ai",
  minimax: "MiniMax",
  alibaba: "Alibaba",
};
type Model = { id: string; name: string; owned_by: string; type?: string; tags?: string[]; released?: number };

// The Gateway lists hundreds: keep each maker's three newest that can use tools, without speed or batch twins.
function shortlist(all: Model[]) {
  return Object.keys(MAKERS).flatMap((maker) =>
    all
      .filter((m) => m.owned_by === maker && m.type === "language" && m.tags?.includes("tool-use") && !/-(fast|ultrafast|batch)$/.test(m.id))
      .sort((a, b) => (b.released ?? 0) - (a.released ?? 0))
      .slice(0, 3),
  );
}

let listed: Model[] | undefined;
// The chosen model may be older than the shortlist; its proper name comes from the full list.
let names = new Map<string, string>();

function Option({ id, name }: { id: string; name: string }) {
  const maker = id.split("/")[0]!;
  return (
    <option value={id}>
      <i className="maker" aria-hidden="true" style={MAKERS[maker] ? { maskImage: `url(/logos/${maker}.svg)` } : undefined} />
      <span>{name}</span>
    </option>
  );
}

export function ModelSelect({ url, initial }: { url: string; initial: string }) {
  const [models, setModels] = useState(listed ?? []);
  const [value, setValue] = useState(initial);
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (listed) return;
    fetch(`${url}/models`)
      .then((r) => r.json())
      .then((body: { data: Model[] }) => {
        names = new Map(body.data.map((m) => [m.id, m.name]));
        setModels((listed = shortlist(body.data)));
      })
      // Offline, the chosen model is still there and any other can be typed.
      .catch(() => {});
  }, [url]);
  if (typing)
    return <input name="model" placeholder="maker/model" required autoFocus />;
  return (
    // Chrome copies the chosen option into the button once, so a new list needs a new select.
    <select key={models.length} name="model" value={value} onChange={(e) => (e.target.value ? setValue(e.target.value) : setTyping(true))}>
      <button type="button">
        {createElement("selectedcontent")}
      </button>
      {!models.some((m) => m.id === initial) && <Option id={initial} name={names.get(initial) ?? initial.split("/").pop()!} />}
      {Object.entries(MAKERS).map(([maker, label]) => {
        const own = models.filter((m) => m.owned_by === maker);
        return own.length ? (
          <optgroup key={maker} label={label}>
            {own.map((m) => (
              <Option key={m.id} id={m.id} name={m.name} />
            ))}
          </optgroup>
        ) : null;
      })}
      <option value="">
        <i className="maker" aria-hidden="true" />
        <span>Other model…</span>
      </option>
    </select>
  );
}
