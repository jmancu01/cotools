# Cotools roadmap

Create a browser app by describing what you want to change, preview it on the site, and approve it once. Chrome runs the saved app locally on future visits. Claude Code or Codex can generate and edit apps. The bundled Twitter Retro preview also works offline.

All four phases are implemented. The browser suite exercises Twitter Retro on a local fixture with simulated provider replies. The signed-in Chrome check covered the toolbar grant, generated and bundled previews, a follow-up edit, scrolling and discarding changes. Saving, offline restart and rollback are covered in the isolated browser suite.

## Phase 1 — Connect Chrome to Claude Code

Open a side panel, connect to the local CLI through Native Messaging on macOS, check sign-in status, stream replies, stop a response, and resume a conversation.

## Phase 2 — Save a change on one site

Select an element or a group of similar elements and describe a change. Preview the validated actions, then approve the change and grant site access to save it. Apply the saved tool automatically on future visits.

For example, add a dismiss button to each product on a marketplace. Dismiss three products, reload the page, and verify that they stay hidden and can be restored.

## Phase 2.5 — Customize an entire site

Turn one natural-language request into a named app that changes several parts of a site together. The user should not have to select each element separately.

- Generate and validate custom CSS for layout, typography, colors, icons, and component visibility. Scope changes to the approved site.
- Preview all changes together. Canceling a preview restores the previous appearance, including any previously approved version of the app.
- Keep changes active as the site loads more content or navigates between views without a full reload.
- Let the user revise the saved app through conversation, preview the revision, and approve it in place.
- Let the user disable the app and immediately remove its changes while preserving the site's content and other active apps.

### Acceptance test — Twitter Retro

1. Open `https://x.com` and make a single request.

   > Give Twitter its 2012 look. Use a light blue header, classic typography, rounded buttons, and a bird icon. Hide Grok and Premium promotions.

2. Check the header, navigation, and timeline in one preview. Approve the result and save it as **Twitter Retro** for `x.com`.
3. Close the panel, restart Chrome, and revisit `x.com` with the local bridge unavailable. Verify that the theme loads automatically without a model call or token usage. Check that an unrelated site is unchanged.
4. Scroll to load more posts, open a profile, and return to the timeline. Verify that the theme still applies and that controls work without duplicate icons or buttons.
5. Reconnect Claude Code and ask it to make the header darker. Cancel the preview and verify that the original blue returns. Repeat and approve the edit. Reload and verify that the same app now uses the darker header.
6. Disable Twitter Retro. Verify that the original site appearance returns immediately and survives a reload. Re-enable the app and verify that the edited theme returns.

## Phase 3 — Manage a library of apps

**My Apps** groups saved tools and themes by site. Enable individual apps, revoke site access and restore previous versions. The [local SDK](sdk.md) supplies consistent controls and theme components. Claude Code and Codex support both chat and app generation.
