// Messages written while the agent is still working. They wait here and go one at a time.
import { useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./Chat";
import { I } from "../../extension/kit.js";
import type { Pending } from "./state";

export type Queued = Pending;

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
// Opened or pressed from the keyboard: nothing travels (see panel.css).
const still = () =>
  calm() || document.documentElement.hasAttribute("data-still");

export function Queue({
  items,
  busy,
  remove,
  edit,
  sendNow,
  move,
  clear,
}: {
  items: Queued[];
  busy: boolean;
  remove: (id: string) => void;
  edit: (item: Queued) => void;
  sendNow: (id: string) => void;
  move: (id: string, to: number) => void;
  clear: () => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  const tops = useRef(new Map<string, number>());
  const [dragged, setDragged] = useState<string>();

  // Rows that stay glide to their new place when one leaves or they are reordered.
  useLayoutEffect(() => {
    const rows = [...(list.current?.children ?? [])] as HTMLElement[];
    const next = new Map(rows.map((row) => [row.dataset.id!, row.offsetTop]));
    for (const row of rows) {
      const before = tops.current.get(row.dataset.id!);
      const by = before === undefined ? 0 : before - next.get(row.dataset.id!)!;
      if (by && !still())
        row.animate(
          [{ transform: `translateY(${by}px)` }, { transform: "none" }],
          { duration: 220, easing: "cubic-bezier(.22,1,.36,1)" },
        );
    }
    tops.current = next;
  }, [items]);

  if (!items.length) return null;
  return (
    <section className="queue" aria-label="Queued messages">
      <header>
        <span aria-live="polite">
          {busy ? "Queued" : "Queue paused"}
          <small>{items.length}</small>
        </span>
        {!busy && (
          <button type="button" onClick={() => sendNow(items[0]!.id)}>
            Resume queue
          </button>
        )}
        {items.length > 1 && (
          <button type="button" onClick={clear}>
            Clear
          </button>
        )}
      </header>
      <ol ref={list}>
        {items.map((item, i) => {
          const label =
            item.text || (item.images.length ? "Image" : "Picked element");
          return (
            <li
              key={item.id}
              data-id={item.id}
              data-dragged={dragged === item.id || undefined}
              draggable={items.length > 1}
              tabIndex={0}
              aria-label={`${i + 1} of ${items.length}: ${label}`}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", label);
                setDragged(item.id);
              }}
              onDragOver={(e) => {
                if (!dragged) return;
                e.preventDefault();
                if (
                  dragged === item.id ||
                  e.currentTarget.getAnimations().length
                )
                  return;
                move(dragged, i);
              }}
              onDrop={(e) => dragged && e.preventDefault()}
              onDragEnd={() => setDragged(undefined)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.altKey && e.key === "ArrowUp") move(item.id, i - 1);
                else if (e.altKey && e.key === "ArrowDown")
                  move(item.id, i + 1);
                else if (e.key === "Enter") edit(item);
                else if (e.key === "Backspace" || e.key === "Delete")
                  remove(item.id);
                else return;
                e.preventDefault();
              }}
            >
              {item.images[0] && (
                <img
                  src={`data:${item.images[0].mimeType};base64,${item.images[0].data}`}
                  alt=""
                />
              )}
              <span title={label} onDoubleClick={() => edit(item)}>
                {label}
              </span>
              {!!item.references?.length && (
                <small title={item.references.map(r => r.label).join(", ")}>
                  +{item.references.length} context
                </small>
              )}
              {item.target?.url && URL.canParse(item.target.url) && (
                <small title={item.target.url}>
                  {new URL(item.target.url).host}
                </small>
              )}
              <button
                type="button"
                className="ib"
                title={busy ? "Stop and send this now" : "Send this now"}
                aria-label={busy ? "Stop and send this now" : "Send this now"}
                onClick={() => sendNow(item.id)}
              >
                <Icon html={I.up} />
              </button>
              <button
                type="button"
                className="ib"
                title="Edit"
                aria-label="Edit queued message"
                onClick={() => edit(item)}
              >
                <Icon html={I.edit} />
              </button>
              {/* Notify the worker immediately so the next turn cannot claim a row during an exit animation. */}
              <button
                type="button"
                className="ib"
                title="Remove"
                aria-label={"Remove queued message " + label}
                onClick={() => remove(item.id)}
              >
                <Icon html={I.x} />
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
