import { useEffect, useRef } from "react";
import type { Consent as Request } from "../../shared/chat/protocol";

export function ConsentDialog({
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
  const cloud = "cloud" in request;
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
        {cloud
          ? request.cloud
          : deleting
            ? "Delete app?"
            : "Allow site access?"}
      </h2>
      {cloud ? (
        <>
          <p>
            Tansy Cloud is requesting this action
            {request.host ? " on " + request.host : ""}. The result is shared
            with the model.
          </p>
          <pre>{request.details}</pre>
        </>
      ) : deleting ? (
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
          {cloud ? "Allow once" : deleting ? "Delete app" : "Allow and save"}
        </button>
      </div>
    </dialog>
  );
}
