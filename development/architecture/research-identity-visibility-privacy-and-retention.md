---
doc_type: architecture
slug: research-identity-visibility-privacy-and-retention
scope: Local access policy and conversation retention
summary: How the local app grants access, reads legacy research headers, and retains conversations in Trash.
status: current
last_reviewed: 2026-12-10
tags: [research, identity, privacy, retention, access]
depends_on: [core-session-engine]
implements: []
---

# Architecture: Conversation Access and Retention

## One deployment: the local app

Alt Theory runs on the user's own machine, for one owner. There are no
accounts, no sign-in, and nothing deletes content the user did not delete.
The hosted
study mode (`ALT_THEORY_MODE=hosted`: accounts with participant / researcher
/ admin roles, per-owner session filtering, `research` / `private`
visibility, and hard deletion of private conversations after 7 inactive
days) was removed on 2026-09-26. The VPS study deployment that used it runs
an older release and is unaffected. `ALT_THEORY_MODE=local` survives only as
the development opt-in for the `~/.alt-theory` store paths
(`local-mode-paths.ts`).

## Access policy

Every REST route and WebSocket action that lists a conversation or touches
an existing conversation's content asks `web-server/access-policy.ts`
(`AccessPolicy`: `canList(viewer, sessionId)`,
`canReadContent(viewer, sessionId)`). The guards around it
(`requireSessionRestContentAccess`, the WebSocket
`requireSessionWsContentAccess`, the list and activity filters) only check
that the conversation exists; the WebSocket guard also refuses a
conversation in Trash (the REST guard cannot: restore and permanent delete go
through it). Local Agent content routes also require restoring a
conversation from Trash before opening or running it. Machine-level actions — creating conversations, projects and
their main folders, model keys, app settings — belong to the machine owner
and do not ask the policy; a multi-user deployment would have to gate them
as well. The one policy is
`localAccess`: the owner sees everything. A future multi-user deployment
supplies its own policy at this seam — deciding from the request and what it
keeps about each conversation — instead of adding inline rules to routes.
Routes that manage the machine's own model keys or write the user's own
folders are marked in `server.ts` as never to be exposed to other users.

## Historical session headers

The local app ignores `studyTag`, `visibility`, and `consentSnapshot` in older
`records/session.json` files. New conversations omit these fields. Older
A/B arms retain their recorded lineage for family operations and are filtered
from the conversation list.

## What deletes a conversation

Only the user does: Delete moves a conversation to Trash, and the Trash sweep
purges it 30 days later (`sweepExpiredDeletedSessions`), never while it is
open. Permanent deletion leaves `records/deleted.json` as a tombstone.

## Verification anchors

- `alt-theory-app/web-server/session-records.test.ts`
- `alt-theory-app/web-server/session-deletion-lifecycle.test.ts`
- `alt-theory-app/web-server/backend-server.integration.ts` ("a local server
  serves every conversation, whatever an old header or account file says")
