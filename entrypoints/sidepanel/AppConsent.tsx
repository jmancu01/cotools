import { useEffect, useRef, useState } from "react";

type Request = { name: string } | { sites: string[]; main: boolean };

// Never carry approval across turns, reconnects or concurrent agent requests.
export function useAppConsent() {
  const [request, setRequest] = useState<Request>();
  const pending = useRef<((allow: boolean) => void) | undefined>(undefined);
  const owner = useRef("");
  function ask(next: Request, chat: string) {
    if (pending.current) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      pending.current = resolve;
      owner.current = chat;
      setRequest(next);
    });
  }
  function answer(allow: boolean) {
    pending.current?.(allow);
    pending.current = undefined;
    setRequest(undefined);
  }
  return {
    // Each chat asks for itself, so one finishing never dismisses another's question.
    for: (chat: string) => ({
      confirmScope: (sites: string[], main: boolean) =>
        ask({ sites, main }, chat),
      confirmDelete: (name: string) => ask({ name }, chat),
    }),
    cancel: (chat?: string) => {
      if (chat === undefined || owner.current === chat) answer(false);
    },
    dialog: request && <ConsentDialog request={request} answer={answer} />,
  };
}

function ConsentDialog({
  request,
  answer,
}: {
  request: Request;
  answer: (allow: boolean) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const deleting = "name" in request;
  // Close before unmounting, so focus returns to what opened the dialog.
  function done(allow: boolean) {
    ref.current?.close();
    answer(allow);
  }
  return (
    <dialog
      ref={ref}
      id="app-consent"
      aria-labelledby="app-consent-title"
      onCancel={() => done(false)}
    >
      <h2 id="app-consent-title">
        {deleting ? "Delete app?" : "Allow site access?"}
      </h2>
      {deleting ? (
        <p>Delete {request.name}? Its chats will stay in your history.</p>
      ) : (
        <>
          <p>
            This app can read and change the following pages on every visit.
          </p>
          <ul>
            {request.sites.map((site, i) => (
              <li key={i}>{site}</li>
            ))}
          </ul>
          {request.main && (
            <p>Its script can also access the site's own JavaScript.</p>
          )}
        </>
      )}
      <div className="two-btn">
        <button className="btn quiet" onClick={() => done(false)}>
          Cancel
        </button>
        <button
          className={deleting ? "btn danger" : "btn"}
          onClick={() => done(true)}
        >
          {deleting ? "Delete app" : "Allow and save"}
        </button>
      </div>
    </dialog>
  );
}
