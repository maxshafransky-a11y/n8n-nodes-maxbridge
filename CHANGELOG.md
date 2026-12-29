# Changelog

All notable changes to this project will be documented in this file.

## [0.2.1] - Unreleased

- Add an English and Russian n8n 3 migration notice to actions, tools and triggers. Document standard and checksum-pinned installs.
- Reject multiple JSON keyboards before sending in action version 2. Keep version 1 requests unchanged.
- Report invalid JSON against the actual workflow node and item.
- Keep existing actions and tools on node version 1. On new version 2 actions, edit attachments only with Replace or Remove All. Check recipient IDs and Raw API paths before sending.
- New version 2 actions check attachment groups and the 12-item limit for JSON input. Version 1 keeps its earlier JSON behavior.
- Add optional Chat Update output controls in action version 2. Keep full responses by default.
- Improve operation descriptions, ID and upload errors, authentication guidance and input item tracking. Keep existing trigger fields and subscriptions.

## [0.2.0] - 2026-12-27

### Added

- Use 24 actions for messages, chats, bot settings, videos, uploads and Raw API calls. Select from 23 event types in MAX Bridge Trigger.
- Build inline keyboards, send files from binary fields and expose supported actions to an AI Agent.
- Choose a custom webhook path and protect scheduled posts with an optional idempotency key and queue check.

### Changed

- Validate the recipient before sending or uploading. Add `deleted: true` on confirmed message deletion. Keep the message ID returned by MAX when editing or deleting a message.
- Choose simplified, raw or selected fields for bot, chat and member reads in MAX Bridge Tool. Existing Simplify settings still apply.
- Use API2 with the included public root certificate by default. Automatic mode tries Legacy only when the TLS issuer is untrusted. Existing credentials and version 1 node identifiers are preserved.
- Validate link URLs consistently across both keyboard editors and legacy attachments. Leave Notify enabled for channel posts.
- Require an explicit confirmation before an empty command list can clear the bot menu.
- Keep existing single sends and optional file captions. With splitting enabled, omit whitespace-only captions and preserve whole characters across parts.
- Keep the saved subscription address when removal is uncertain. A confirmed missing subscription counts as removed. Incomplete lists cannot prove removal.
- Stop a webhook move if MAX does not confirm the creation time. Allow a new attempt after a verified rollback when the prior removal did not run or was rate-limited.
- Reject imprecise numeric IDs before sending. Exact string IDs remain supported. With Require File enabled, only images can use a URL alone.
- Retry temporary read failures after a confirmed webhook registration without repeating the write. Accept boolean and string confirmations from MAX proxies.

### Upgrade notes

- Back up workflows and credentials before updating. Check webhook delivery after reactivation, especially for older subscriptions without a secret.
- To roll back, restore 0.1.5 and the original workflow backup. New operations and version 2 trigger settings need 0.2.0.

## [0.2.0-rc.11] - Unreleased

- Treat MAX `not.found` as a completed unsubscribe across supported spellings of `DELETE /subscriptions`, including full MAX URLs and inline queries.
- Validate button labels in legacy Attachments JSON before sending. Keep additional button properties intact.

## [0.2.0-rc.10] - Unreleased

- Check scheduled batches before writing with Retry On Fail. Reject ambiguous scheduled POST paths before they lose queue or idempotency settings.
- Bind production subscriptions to workflow, node and credential IDs across renames. Preserve version 1 settings and isolate test listeners.
- Align custom URL checks, validate file URLs and button payloads, ignore empty Link objects and retain safe field hints on HTTP errors.

## [0.2.0-rc.9] - Unreleased

- Rotate automatic webhook secrets on URL changes and reuse them for reactivation at the same URL. Keep manual secrets and existing 0.1.5 migration behavior.
- Reject empty query or fragment delimiters in custom base URLs and overlong JSON button labels before sending.
- Show scheduled POST controls with an optional trailing slash or inline query. Check the queue with one unambiguous chat_id in Query or in the path.

## [0.2.0-rc.8] - Unreleased

- Block MAX access tokens in request paths before sending, including percent-encoded paths and custom base paths.
- With Require File enabled, validate uploaded media and reject incomplete photo maps even when another attachment is valid.
- Explain how to resolve the channel notification error without retrying a send or changing chat notification settings.

## [0.2.0-rc.7] - Unreleased

- Restrict the unsigned 0.1.5 compatibility path to the original configured webhook URL. A change of path or host no longer inherits that exception during registration or after a lost reply.
- Accept valid image photo maps from Upload and Return Attachment when Require File is enabled.
- Reject inline Raw API query names containing the access token before sending a request, including encoded names.

## [0.2.0-rc.6] - Unreleased

- Prepare the generated secret before renewing a 0.1.5 subscription at the same URL. If n8n saves the workflow before MAX replies, the saved trigger can still check incoming headers. A later activation retries the renewal until MAX confirms it.
- Retain the prepared key after a lost or empty response to same-URL legacy renewal. A previously unsigned subscription may need reconnection. Check the format of a legacy manual secret before unpublishing a workflow.

## [0.2.0-rc.5] - Unreleased

- Keep the original MAX Bridge Trigger parameters for existing workflows. New triggers use Events and group optional webhook settings under Additional Fields.
- Document how to re-register a legacy webhook in the running editor. A restart alone may keep the old subscription without adding a secret.

## [0.2.0-rc.4] - Unreleased

- Add optional Check Scheduled Queue for channel or chat posts. It stops on an occupied time, a repeated key in the same run or an incomplete queue. Concurrent writers still need coordination.
- Stop automatic HTTP 429 retries for POST /scheduled-messages. Check the channel queue before retrying.
- Add optional Require File to Send. It checks for a file, image, video or audio attachment before sending any part of a message.

## [0.2.0-rc.3] - Unreleased

- Keep Text, Format and Additional Fields available on Send and Edit when a workflow retains a disabled callback update flag.
- Add an optional UUID v4 Idempotency Key to Raw API for scheduled posts. Existing calls without a key keep their previous behavior.
- Clarify persistent callback confirmations, attachment combinations and how to track the current ID when rescheduling a post.

## [0.2.0-rc.2] - Unreleased

- Added four filters for scheduled channel posts. MAX Bridge Trigger now offers 23 filters.
- Re-register the webhook secret when upgrading an existing 0.1.5 subscription. Keep the previous URL until MAX confirms the change. Reject incorrect secrets with HTTP 401. Stop for manual review when MAX lists an automatic or custom URL without a matching saved registration.
- Preserve forwards with an empty body in message history and detect repeated pagination markers or missing pages. Pass legacy Link JSON with text to MAX.
- Reject a sticker and a keyboard in the same message. Pace sends and callback answers within each run. Disable n8n Retry On Fail before sending split text to avoid repeating delivered parts.
- Detect nested HTTP 429 responses, reject failed uploads and keep signed upload URLs and bot credentials out of upload errors.

## [0.2.0-rc.1] - Unreleased

- MAX Bridge now offers 24 actions, including message history, chat and member management, bot commands and video lookup. MAX Bridge Trigger offers 19 event filters.
- Compose messages with seven button types, keyboard JSON, binary files, image URLs, reusable media tokens, stickers and locations. Edit or clear media and buttons together. Long sends can split into plain text parts and return `messageIds`. Check delivery before retrying a partially sent message.
- Set **Webhook Path** to name a trigger URL. Leave it blank to preserve existing URLs. Manual tests and production use separate subscription data.
- **Automatic** uses API2 with the public root supplied only for that endpoint. Legacy fallback is limited to missing TLS issuers before HTTP. Choose **API2** or **Legacy** to pin a domain. Credentials in Automatic are tested on API2. Only trusted HTTPS custom URLs are supported.
- The node handles rate limits with bounded backoff and checks explicit MAX rejections. Subscription removal tolerates an already missing registration.
- New webhook subscriptions can generate a secret automatically. Existing workflow type identifiers, credentials and JSON fields stay compatible with 0.1.5.
- The bot token stays out of multipart uploads. Raw API rejects credential tokens in the query. TLS verification remains enabled.
- Use the same npm package. The prerelease channel is `rc`. After a stable release, administrators can update from **Settings → Community nodes** where instance policy permits it.

## [0.1.5] - 2026-03-19

- Fixed MAX transport helpers to bind the n8n execution context correctly when calling `httpRequestWithAuthentication`
- Stopped action-node error handling from masking the original runtime error when `getNode()` is unavailable in n8n partial execution contexts

## [0.1.4] - 2026-03-19

- Disabled AI tool exposure for `Max Trigger` so n8n activates and publishes it through the normal trigger lifecycle

## [0.1.3] - 2026-03-19

- Renamed the AI tool wrapper generated from `Max` to `Max Tool` so it is visually distinct from the regular action node in n8n

## [0.1.2] - 2026-03-19

- Fixed Max Trigger error handling so missing getNode() in n8n trigger contexts no longer crashes manual testing with the message this.getNode is not a function

## [0.1.1] - 2026-03-18

- Replaced the attachment retry delay helper with n8n-workflow sleep so the published package passes n8n community scan security checks

## [0.1.0] - 2026-03-18

- Foundation scaffold created for `n8n-nodes-maxbridge`
- Project plan, package metadata, CI workflow stubs, and node skeletons added
- MAX credentials, transport helpers, upload helpers, and API error parsing implemented
- Message, Upload, Raw API, and Trigger execution flows implemented for the initial project scope
- Automatic `attachment.not.ready` retry/backoff added for message operations with attachments
- Message responses now expose a top-level `messageId` alias based on the live MAX `body.mid` field
- Local package verification script added for unpublished workspace checks
- Release workflow extended with published package scanning after npm publish
- Package renamed to `n8n-nodes-maxbridge` for npm availability
- Real GitHub repository metadata configured for release packaging
