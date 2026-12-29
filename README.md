# n8n-nodes-maxbridge

MAX Bridge connects [n8n](https://n8n.io/) to the [MAX Bot API](https://dev.max.ru/docs-api). Send a message with a file and buttons, reply to events, manage chats, or give an AI Agent a specific MAX action.

This is an independently maintained community integration. [The first commit](https://github.com/maxshafransky-a11y/n8n-nodes-maxbridge/commit/134ebb1) dates to March 18, 2026. The [npm package](https://www.npmjs.com/package/n8n-nodes-maxbridge?activeTab=versions) continues the same release history, including [0.1.5](https://registry.npmjs.org/n8n-nodes-maxbridge/0.1.5). See the [changelog](https://github.com/maxshafransky-a11y/n8n-nodes-maxbridge/blob/main/CHANGELOG.md) before upgrading.

> **Upgrading to n8n 3?** Check your server settings before upgrading. n8n 3 disables unverified packages by default. Existing installations of MAX Bridge may stop loading. MAX Bridge is for self-hosted n8n and is unavailable on n8n Cloud.
>
> **Переходите на n8n 3?** Проверьте настройки сервера заранее. [Инструкция на русском](#ru-n8n-3).

## Moving to n8n 3

On n8n 2, ask an owner or administrator to open **Settings → Migration Report → Instance issues**. Record your installed versions and back up the database, encryption key, persistent n8n volume and deployment settings together. A workflow export alone cannot restore credentials or subscriptions.

### Standard npm installation

If your security policy allows unverified packages, set both environment variables on the n8n server, workers and separate webhook processors. In Docker Compose, merge these lines into each service’s existing environment.

```yaml
environment:
  N8N_COMMUNITY_PACKAGES_ENABLED: "true"
  N8N_UNVERIFIED_PACKAGES_ENABLED: "true"
```

The first setting enables community packages and defaults to true. The second allows **all** unverified packages on the instance, including MAX Bridge. Only install packages you trust. Recreate the affected containers without removing persistent volumes. A simple restart does not apply changes to the Compose environment.

### Managed installation with a pinned version

To keep `N8N_UNVERIFIED_PACKAGES_ENABLED=false`, leave community packages enabled and ask your administrator to use the [managed package list](https://docs.n8n.io/integrations/community-nodes/installation-and-management/environment-variable-installation/). **Include every community package you need before enabling this mode.** n8n removes installed packages missing from the list at startup and makes **Community nodes** read-only.

For MAX Bridge, add an object with `name` set to `n8n-nodes-maxbridge`, the exact `version` and its trusted SHA-512 `checksum` to the JSON array in `N8N_COMMUNITY_PACKAGES`. Compare npm’s `dist.integrity` with the archive you reviewed. Update the checksum whenever you change versions. Set `N8N_COMMUNITY_PACKAGES_MANAGED_BY_ENV=true` only after reviewing the complete list.

### Before switching over

Test on a copy with production triggers and outbound automations disabled. Keep the same package version on all processes. Use a test bot and a separate webhook URL. Confirm that **MAX Bridge**, **MAX Bridge Trigger** and **MAX Bridge Tool** load. Run **Bot → Get Info** and check that one event arrives once after a restart.

On the live instance, keep workflow IDs, credentials, webhook paths and secrets unchanged. If a node disappears, check server settings, mounted volumes and package versions first. For rollback after a database migration, restore the matching pre-upgrade database, volume, key and versions together.

See the [n8n 3 changes](https://docs.n8n.io/changelog/v30-breaking-changes/) and [migration report](https://docs.n8n.io/changelog/v30-migration-tool/).

### RU n8n 3

**Как сохранить работу MAX Bridge при переходе на n8n 3**

До обновления попросите администратора открыть **Settings → Migration Report → Instance issues** в n8n 2. Сделайте резервную копию базы данных, ключа шифрования, тома и настроек сервера. Экспорт одного workflow не сохранит всё необходимое для восстановления.

- **Если устанавливаете ноды через интерфейс**, используйте [пример Docker Compose выше](#standard-npm-installation). На сервере n8n, всех workers и отдельных обработчиках вебхуков проверьте обе переменные. `N8N_COMMUNITY_PACKAGES_ENABLED=true` включает пакеты сообщества. `N8N_UNVERIFIED_PACKAGES_ENABLED=true` разрешает все пакеты без верификации. Согласуйте это с администратором. Пересоздайте изменённые контейнеры, сохранив тома.
- **Если разрешены только определённые пакеты**, можно оставить `N8N_UNVERIFIED_PACKAGES_ENABLED=false`. При включённых пакетах сообщества задайте в `N8N_COMMUNITY_PACKAGES` полный список разрешённых пакетов. Для MAX Bridge укажите имя `n8n-nodes-maxbridge`, точную версию и проверенную сумму SHA-512 именно этой версии в поле `checksum`. Только после проверки списка включите `N8N_COMMUNITY_PACKAGES_MANAGED_BY_ENV=true`. При запуске n8n удаляет из установки пакеты, которых нет в списке. Управление через интерфейс становится доступно только для чтения.
- **Для проверки** используйте копию без активных рабочих процессов, отдельного бота и тестовый адрес вебхука. Сверьте версии на всех процессах, выполните **Bot → Get Info** и после перезапуска убедитесь, что одно событие приходит ровно один раз. Если узел пропал, проверьте настройки, тома и версии пакета до изменения workflow или подписок.
- **Если API2 недоступен из вашей сети**, проверьте подключение на тестовом боте. Пока MAX поддерживает прежний адрес, его можно выбрать в **MAX API → API Domain → Legacy**. В режиме **Automatic** переключение происходит только при ошибке доверия к издателю сертификата. При тайм-ауте проверьте результат в MAX до повтора запроса.
- **Для отложенных постов** отключите **Retry On Fail**, если используете **Check Scheduled Queue**. Иначе нода остановит весь набор до первого запроса, включая чтение. С **Continue On Fail** каждый элемент получит ошибку. При необходимости разделите чтение и создание постов.
- **Версии узлов сохраняются.** Старый Trigger v1 остаётся на v1 с полем **Update Types**. Существующий Trigger v2 остаётся на v2 с полем **Events**. Кнопки одного сообщения объединяйте в одну клавиатуру с несколькими рядами.

## Installation and upgrades

On a self-hosted instance that permits the package, open **Settings → Community nodes** as an owner or administrator. Install `n8n-nodes-maxbridge`. If it is already installed, use **Update** when the stable release appears. Back up the workflow first. Keep the same package name and existing credentials.

- The 0.2 release line uses **MAX Bridge**, **MAX Bridge Trigger** and **MAX Bridge Tool** in the editor. The saved identifiers `max`, `maxTrigger`, `maxTool` and `maxApi` stay the same. Existing actions and tools keep version 1. New actions and tools use version 2. Existing canvas labels can stay as they are.
- Changing the package version does not require upgrading node versions on the canvas. Review the attachment rules below before switching an existing action to version 2.
- If an administrator manages packages through the environment, update the pinned version and integrity in the deployment configuration. Use the same version on the main instance and all workers. Restart them together. Do not edit a running container to override the policy.
- Prerelease builds use the `rc` tag. Routine upgrades follow `latest`. To roll back, restore the previous package version and the workflow backup. New operations require the new version.

## Credentials and connectivity

Create **MAX API** credentials with the bot's **Access Token**. Start with **Bot → Get Info** to check access without sending a message. Keep the token in credentials. Never include it in a URL, query, workflow export or screenshot.

Select **API Domain** in the credentials.

| Setting | Connection and credential test |
| --- | --- |
| Automatic (default) | Operations start on `https://platform-api2.max.ru`. Only a missing TLS issuer before the HTTP request allows a fallback to `https://platform-api.max.ru`. The credential test checks API2 only. |
| API2 | Use API2 for every operation and for the credential test. |
| Legacy | Use the previous official address for both while MAX supports it. |

If your server cannot reach API2, test **API Domain → Legacy** with **Bot → Get Info** before switching an existing connection. Automatic mode does not switch on DNS failures, timeouts or HTTP errors. After a timeout, check the result in MAX before retrying a write.

The [MAX API](https://dev.max.ru/docs-api) uses API2. The package supplies the verified public Russian Trusted Root CA to the n8n HTTP helper only for this endpoint. Every TLS handshake checks the certificate and hostname. No proxy service, global trust change or recurring task is required. A change of root may require a package update. The release workflow verifies the certificate before publishing.

**Use Custom Base URL** overrides the selection. Set **Base URL** only to a trusted HTTPS server that may receive your bot token. Custom endpoints never use automatic fallback. Unrelated hosts use the instance's trust store. The connection test preserves the configured proxy path, including literal percent signs and encoded segments. Keep the bot token out of the URL. If a saved or imported proxy hostname contains the token, the node stops before sending a request. Correct the address in the credential.

The node does not switch domains after a timeout, connection reset, HTTP error, expired certificate or hostname mismatch. On HTTP 429, the HTTP helper can retry on the same host after 1, 2 and 4 seconds. It skips these retries for `POST /scheduled-messages` and for Trigger registration and removal. n8n can start another activation attempt independently. The node reports both `{"success":false}` and `{"success":"false"}` from MAX as errors, even for HTTP 200. For HTTP failures wrapped by n8n, the node keeps the status and retry signals and omits the server response body.

## MAX Bridge

| Resource | Actions |
| --- | --- |
| Message | Send, Get, Get Many, Edit, Delete, Answer Callback |
| Chat | Get, Update, Send Action, Get Pinned Message, Pin Message, Unpin Message, Get Bot Membership, Leave, Get Administrators, Get Members, Remove Member |
| Bot | Get Info, Set Commands |
| Video | Get |
| Upload | Get Upload URL, Upload Binary, Upload and Return Attachment |
| Raw API | Call Endpoint |

For **Message → Get Many** and **Chat → Get Members**, set **Limit** to a positive integer when **Return All** is off. An expression can return a number or a string of digits, such as `"25"`. The default is 50. An invalid limit stops that item before the first request.

### Send a message or file

Use one `inline_keyboard` attachment per message. Put all rows in its `payload.buttons` array. Version 2 checks JSON keyboards before sending, editing or updating a message in a callback. Version 1 preserves its existing JSON handling.

1. Set **Resource** to **Message**, **Operation** to **Send** and **Recipient Type** to **Chat** or **User**. Set the matching ID and **Text**. A missing or blank **Chat ID** or **User ID** stops that item before upload or delivery. Keep long numeric IDs as strings from the source. If a numeric ID falls outside the safe integer range, enter the original digits as text. Converting a rounded value to a string cannot restore it.
2. Under **Attachments**, choose **Binary File**, **Image URL**, **Token**, **Sticker** or **Location**. For a binary item set **Input Binary Field** to its property, such as `data`. Set **Send As** or let the node infer the type from MIME. **File Name** overrides the original name. The default **Input Binary Field** is `data`. For a dynamic name, use an expression on an existing Binary File row. An empty expression result stops the action before upload. Check that the field exists on every input item. n8n can discard an expression that replaces the entire Attachments collection. Enable **Additional Fields → Require File** to stop before sending any text if there is no image, video, audio or file attachment. Only images support a URL alone. For video, audio and other files, use a binary field or an upload token. A keyboard, sticker or location alone will fail this check. It is off by default.
3. For **Inline Keyboard** choose **Buttons** and set each button's row, text and type. Available types are callback, link, message, contact request, location request, copy to clipboard and mini app. **JSON** accepts a list of rows such as `[[{"type":"callback","text":"Confirm","payload":"confirm"}]]`. Use at most 30 rows, with up to seven buttons per row or three when the row contains a link, app, contact or location button.
4. Choose one of **Reply To Message ID**, **Forward Message ID** or **Link (JSON)**. Use **Forward Message ID** on its own. An empty Link object is ignored. Require File checks the shape of a token, photo map or HTTP(S) URL and cannot verify remote file availability. For older workflows the node passes **Link (JSON)** with text through to MAX. For an edit or a callback update, choose whether to keep, replace or remove the attachments and keyboard together. **Remove All** clears both. Disable **Update Message** to send only a callback notification.

For a visible confirmation on a text-only message, choose **Message → Answer Callback**. Use `{{ $json.callback.callback_id }}` for **Callback ID**, enable **Update Message**, set **Text** to `Confirmed` and choose **Remove All** to remove the buttons. This also clears any media. Check the message ID, sender and callback payload before acting. A notification alone is temporary.

A message can contain up to 12 attachments including the keyboard. Version 2 checks the limit and supported combinations for JSON before sending. Version 1 preserves legacy JSON forwarding. MAX may reject invalid combinations. Combine images and videos. A single file, audio clip or location can have a keyboard. A sticker must be sent alone. Existing **Binary Property**, **Binary Type** and **Attachments (JSON)** fields remain available. You can also pass `{{ [$json.attachment] }}` from **Upload → Upload and Return Attachment** to **Attachments (JSON)**. **Version 1** preserves the original behavior. An explicit JSON array on an edit overrides **Keep Unchanged**. Even `[]` removes files and buttons. Omit **Attachments (JSON)** to keep them. **Version 2** accepts JSON for edits only under **Replace**. **Keep Unchanged** preserves the original attachments, including when hidden inputs contain stale JSON. Use **Remove All** to clear them. For **Edit** and **Answer Callback**, **Replace** combines the supplied JSON attachments and the visual editor entries into one replacement list. Clear the JSON field to use only the visual entries. Supply a keyboard in just one place.

**File captions are optional.** In Send, Edit and Answer Callback, use `{{ $json.caption }}` in **Text**. A missing value, `null` or any other non-string leaves the caption out of the request, as in 0.1.5. To display a number such as zero, use `{{ String($json.caption ?? '') }}`.

Send keeps the text and its format in one message by default, including in workflows saved with 0.1.5. [MAX limits text to 4,000 characters](https://dev.max.ru/docs-api/objects/NewMessageBody/) and may reject a longer message.

With **Split Long Text** on, a caption made entirely of whitespace is omitted and the file is kept. For text with content, splitting preserves spaces and line breaks without sending a part containing only whitespace. If a character or a run of spaces or line breaks makes this impossible, the node stops before uploading or sending that item. Shorten the indicated text and retry.

For long or variable text such as AI replies, enable **Message → Send → Additional Fields → Split Long Text** once. Choose **Plain Text** if your message may need splitting. Text up to 4,000 UTF-16 units still uses the selected format. Longer text is split at paragraph or word boundaries where possible, keeping emoji intact. Some emoji use several units. Split parts use plain text, so Markdown and HTML appear literally. Media and replies go with the first part and the inline keyboard with the last. The output includes the last response and `messageIds` for delivered parts. If a part has no confirmed message ID, the node stops before sending further parts. Check the destination before retrying to avoid duplicates. An edit must fit in one message. Attachment processing retries require the explicit code `attachment.not.ready`.

Turn off **Retry On Fail** for split messages. The node rejects a split send with that option enabled because n8n can repeat delivered parts. With **Continue On Fail**, check each item's error. Before repeating a batch, check which messages reached MAX. A retry of the whole batch can duplicate earlier items.

In a single run the node spaces sends to the same recipient and spaces callback answers by at least 600 ms. Queue concurrent runs and separate tool calls yourself if they share a destination. See [MAX sending limits](https://dev.max.ru/docs-api/methods/POST/messages).

**Message → Delete** adds `deleted: true` when MAX confirms success. Existing `success` and `messageId` fields are preserved. An empty response does not confirm deletion.

Message responses preserve the MAX payload and add fields such as `messageId`, `chatId`, `text` and `senderId` when present. **Get Many** returns one item per message, including forwards with no message body. **Get Members** reports an error when MAX repeats a pagination marker. If a page lacks the expected list, the node discards partial results for that input and reports the error. If the timestamp fails to advance, narrow the date range. Chat moderation requires appropriate bot permissions.

**Bot → Set Commands** replaces the entire command list. Add one row per command and put expressions inside **Name** or **Description**. An empty list stops locally by default. To delete the menu, remove all rows and enable **Confirm Clearing All Commands**. Turn confirmation off before adding commands.

JSON button labels must fit the 128-character limit including spaces. Link buttons in the visual editor, keyboard JSON and legacy attachments use the same HTTP or HTTPS URL check. The 2,048-character limit applies after trimming outer whitespace. Custom base URLs must omit query and fragment delimiters, even empty ones.

For split messages, use **Inline Keyboard → JSON** to put buttons on the last part. A keyboard supplied in the legacy **Attachments (JSON)** field stays with the first part.

In **Attachments (JSON)**, each inline keyboard button needs a nonblank `text` string of 1–128 characters, including spaces. Check older expressions that return numbers or null. Valid buttons keep their original labels and extra properties.

For channel posts, leave **Notify** enabled or omit the field. MAX rejects disabled notifications in channels. You can still disable notifications in chats.

For **Raw API → Call Endpoint**, supply a relative path such as `/me`, an HTTP method and optional JSON. Full HTTPS URLs on `platform-api.max.ru` and `platform-api2.max.ru` also work, including for scheduled POSTs. The configured connection still selects the server. A saved `/scheduled-messages` URL keeps its queue check and idempotency key. Avoid dot segments, backslashes and fragments. Keep the MAX access token out of the path and query, including custom base paths. Enable **Return Full Response** when you need response headers and status.

To unsubscribe, use `DELETE /subscriptions` with the webhook URL in the `url` query parameter. If MAX reports `not.found`, the node treats the subscription as already removed. This also applies to `subscriptions`, a trailing slash, inline query parameters and full official MAX URLs.

When passing an uploaded image to **Send → Attachments (JSON)**, keep the entire attachment, including its `payload.photos` map. **Require File** accepts a nonempty image map with a token for each photo. With this option enabled, an empty or incomplete photo map stops the send even if another file is present. The node also checks the attachment returned by a binary upload.

### Schedule and reschedule a channel post

1. Choose **POST**, set **Path** to `/scheduled-messages` and put `chat_id` in **Query**. Set `text` and a future `scheduled_at` in Unix milliseconds in **Body**. **Idempotency Key** accepts a UUID v4. Generate and save one per logical post before the call and reuse it only for retries of the same request. Leaving it blank sends no key. A retry can create a duplicate even with the same key. After an uncertain result, check the queue with **GET** before retrying. If the post is present, use its current ID and skip the retry.

   **Check Scheduled Queue** is off by default. If any scheduled post uses this guard with **Retry On Fail**, the entire batch stops before the first request, including reads. With **Continue On Fail**, each row returns an error. Split unrelated reads into a separate node if they need to run independently. For a chat or channel where the bot has admin access, enable it with a single `chat_id` in Query or in the path (for example, `/scheduled-messages/?chat_id=-42`) and a future `scheduled_at` in milliseconds. Turn off n8n **Retry On Fail**. Before writing, the node reads up to 100 entries and stops on a full or malformed queue or if another post uses that timestamp, even with different text. A protected item also checks the key and time slot against earlier scheduled attempts in this execution, even if their own check was off. This is a separate read and write. Serialize writers for the same channel and check MAX after a timeout. A post already delivered or removed will no longer appear in the queue.
2. Use the returned `message.body.mid` as `message_id` in **Query** for **PUT** on the same path. Changing the time changes the ID. Read the new `body.mid` from the edit response. With **Return Full Response** enabled, start inside the HTTP response body.
3. For **DELETE**, pass the latest `message_id`. Confirm the result with **GET** and the channel's `chat_id`. After publication the delivered post has its own ID. See [MAX scheduled posts](https://dev.max.ru/docs-api/use-cases/scheduled-messages/) and [the POST contract](https://dev.max.ru/docs-api/methods/POST/scheduled-messages/).

## MAX Bridge Trigger

Use a public [HTTPS webhook on port 443](https://dev.max.ru/docs-api/methods/POST/subscriptions). Omit the port number from the URL. Choose **Test this trigger** for a test URL or publish the workflow for the production URL. The trigger registers its own URL, checks `X-Max-Bot-Api-Secret`, and removes its subscription on deactivation. It preserves the event body and adds `updateType`.

Leave **Webhook Path** empty to preserve the generated path, including the existing webhook ID. Set it to a unique value such as `max/orders-1` for a production path of `/webhook/max/orders-1` and a test path of `/webhook-test/max/orders-1` with standard n8n prefixes. Enter only the path after the prefix. Use ASCII letters, digits, hyphens and underscores, with optional slashes between segments. n8n controls the host and prefix. Check the URL shown in the editor and publish the workflow after a change. Test and production subscriptions have separate state.

Existing triggers keep their saved version. A version 2 trigger created in 0.2.0 keeps **Events** and **Additional Fields**. A version 1 trigger keeps **Update Types** and **Webhook Secret**. Version 1 also supports the optional **Webhook Path** field added after 0.1.5. Keep the original node and its webhook ID when updating the package. New triggers use node version 2 with **Events** and **Additional Fields** for **Webhook Path** and **Webhook Secret**. Replacing the node or changing its version manually can reset saved settings.

Leave **Events** (**Update Types** in version 1) empty for all events, or select from these 23 filters.

- Messages and buttons — `message_created`, `message_edited`, `message_removed`, `message_callback`
- Bot — `bot_started`, `bot_stopped`, `bot_added`, `bot_removed`, `bot_admin_permissions_changed`
- Chat and members — `chat_title_changed`, `user_added`, `user_removed`
- Dialogs — `dialog_muted`, `dialog_unmuted`, `dialog_cleared`, `dialog_removed`
- Comments — `comment_created`, `comment_edited`, `comment_removed`
- [Scheduled channel posts](https://dev.max.ru/docs-api/objects/Update) — `scheduled_message_created`, `scheduled_message_edited`, `scheduled_message_failed`, `scheduled_message_removed`

Leave **Webhook Secret** empty to generate a secret when creating a subscription. Production registration data is stored in workflow static data under a key derived from the workflow, node and credential IDs. Keep these IDs stable when upgrading. Test listeners use a separate part of that state. A manually configured secret takes precedence. For new secrets use 5–256 ASCII letters, digits or hyphens. Underscores remain accepted by the node for compatibility. A missing or incorrect required secret returns HTTP 401 without starting the workflow.

### Upgrading an active trigger from 0.1.5

When n8n restores a 0.1.5 trigger with its original saved URL and matching events, MAX Bridge reuses the existing registration. This includes rebuilding a missing local route in update mode (Reconcile).

Version 0.1.5 stored only the URL. MAX does not return the registered secret, so the trigger cannot reliably detect an in-place change to a legacy secret. To change or remove it, unpublish the workflow with the original settings first. Confirm that the old subscription is gone, edit the secret on the same trigger, then publish and verify delivery. To start signing events for an older unsigned trigger, follow the re-registration steps below.

An existing subscription may keep accepting unsigned requests until it is registered again, only at the original URL configured in n8n. Changing the path or public host requires a new registration. Check the public URL in n8n before changing reverse proxy settings. Restarting n8n or toggling the workflow through the CLI while the server is stopped may leave the old registration in place.

1. Back up the workflow and its static data. Record its production URL and event selection. Keep any existing manual secret unchanged. Check that it meets the current format before unpublishing. If it does not, test a replacement on a separate bot first. Protect workflow exports and backups.
2. Test the upgrade on a separate bot first. If re-registration is needed, choose a quiet period. In the running n8n editor, unpublish the workflow and publish it again with the same trigger. This removes the old subscription before creating its replacement. Events can be missed during the gap.
3. Confirm that MAX lists the same URL once. Send a test event from a different account and check the execution. Verify on the test instance that a missing or incorrect secret receives HTTP 401. A listed URL alone cannot prove which secret MAX stored.

During automatic renewal at the same legacy URL, the trigger prepares a secret before contacting MAX. A lost or empty reply leaves the renewal unconfirmed. While the prepared key is present, unsigned events are rejected. n8n may discard unsaved state after an error. If MAX still sends unsigned events, the workflow can miss them until reconnected. Verify the saved state and the MAX registration after an activation failure or restart.

If activation fails or times out, inspect subscriptions in MAX before retrying. If the old URL is absent, correct the configuration and publish again. If MAX already lists an automatic or custom URL and the node has no matching saved URL, activation stops to protect the existing registration. Restore the saved state or choose a different unique path after checking ownership. Do not run long polling for the same bot.

## MAX Bridge Tool

Connect this tool to an **AI Agent**. Set the resource, action and recipient in the tool configuration. Start with a read-only action. Keep sensitive operations such as removing a member or changing the bot menu under explicit human control. The trigger is available as a workflow entry point only.

For **Bot → Get Info** and **Chat → Get**, **Update**, **Get Members**, **Get Administrators** or **Get Bot Membership**, choose **Output** in the tool.

- **Simplified** returns common fields.
- **Raw** keeps all fields returned by MAX.
- **Selected Fields** includes only **Fields to Include** plus the chat or user ID when available. An empty selection returns only the ID. Selecting a nested field includes its contents.

**Chat → Update** returns the full chat by default. On action version 2, enable **Simplify** or choose a smaller **Output** to limit it. Existing tools retain their saved **Simplify** setting. The regular action node still uses the **Simplify** switch.

### Example workflow for a test chat

Connect **MAX Bridge Trigger** through a **Filter** to **MAX Bridge**. Choose **Message Created** and allow only the test chat ID and a known human sender ID through the filter. Choose **Message → Send** with **Chat** as the recipient. Set **Chat ID** to `{{ $json.message.recipient.chat_id }}` and **Text** to `Received`. Confirm that bot messages do not pass the filter. Send a message from a second account and check for exactly one reply.

## Troubleshooting

- **No events** — check the public webhook URL, active workflow, filters, secret and bot permissions. A localhost address cannot receive callbacks from MAX.
- **Old labels or `this.getNode is not a function`** — verify the installed version on the main process and workers, restart them, then refresh the editor. The context binding fix shipped in 0.1.5.
- **Manual Docker installation** — in a deployment where the administrator manages files directly, check the version with `npm ls n8n-nodes-maxbridge` in the n8n nodes directory on each service. Check the persistent volume if the package disappears after a restart.

## Development

The public npm package is still `n8n-nodes-maxbridge`. Install or update it through n8n as described above.
For development use Node.js 24.24.0, pnpm 11.25.0 and the committed `pnpm-lock.yaml`.
Start in a clean checkout. The project sets a 48-hour minimum release age for dependencies.

```bash
pnpm install --frozen-lockfile --ignore-scripts
pnpm run lint
pnpm run typecheck
pnpm test
pnpm run test:tls
pnpm run scan
pnpm run scan:local
npm pack --ignore-scripts --json > pack.json
node tests/release/verify-archive.ts pack.json
```

The archive check compares the packed files with the tested build and writes `release.tgz` in a clean directory.
The Release workflow only runs manually on a matching version tag. Empty inputs prepare an artifact.
Requesting npm staging requires the exact version, commit and archive SHA-256 from the preparation run.
A maintainer must separately review and approve the staged version in npm.

The implementation uses TypeScript, n8n HTTP helpers and zero runtime dependencies. Local checks do not establish npm provenance or catalog approval.

## License

[MIT license and notices](https://github.com/maxshafransky-a11y/n8n-nodes-maxbridge/blob/main/LICENSE).

### Reactivating a webhook

**Keep the original path when upgrading the package.** Test delivery before making a separate path change. When you publish a changed trigger, n8n can remove the previous subscription before checking the new address. A busy path or a timeout can interrupt delivery even while the workflow appears active. If the old registration is still available to the node during activation, the node checks the new address and its event filters before removing the old registration.

1. Before a move, back up the workflow and its static data. Check that the new production URL is free in both n8n and [MAX subscriptions](https://dev.max.ru/docs-api/methods/GET/subscriptions). Schedule a quiet period. Events can be missed during the switch.
2. After publishing, check the registration and send a test event from another account. Confirm that the intended workflow runs once.
3. If the move fails, wait for any activation attempts to finish. Inspect both addresses in MAX. Leave any unrelated or uncertain registration untouched. If the old address is free, unpublish the failed revision, restore the original path on the same trigger with its original webhook ID and credentials, then publish again. Leave **Webhook Path** empty if it was empty before. Verify the subscription and delivery again.

The default n8n activation service can reuse the failed activation context to protect the old registration during cleanup. A host that reloads URL-only state loses this context. Do not transfer the old address to another workflow during an upgrade or after a failed activation.

If the check before removal fails, no delete request is sent. If MAX refuses removal with HTTP 429 and the trigger has a saved registration time, wait before trying to deactivate again. The trigger checks the URL and creation time on the next attempt. It never automatically resends the delete request. A timeout or server error during removal still requires confirmation that the old registration is gone.

MAX Bridge remembers the creation time reported by MAX for a registration. After a successful registration it reads the subscription back. On a timeout, a connection reset or HTTP 503, it retries the read up to twice with short pauses. It does not repeat the registration request. If all three reads fail, follow the recovery steps below. If a new registration has no valid creation time, the trigger stops before removing the previous address. Verify ownership of both addresses in MAX. After a failed preflight or an explicit 429 on the old address, you can retry the move once the new registration has been removed and the original timestamp verified. For a saved 0.1.5 URL with matching events it records the first available timestamp without forcing a new registration. If only the URL was saved and the events differ, verify ownership before changing filters or removing the webhook. A changed timestamp, an ambiguous registration list or a missing previously recorded time blocks automatic replacement and deletion. If a removal times out, the node checks whether the URL is gone before clearing its state.

If MAX may have accepted a registration but returns an empty, malformed or inconclusive response, the trigger keeps the address for verification. During a move, an uncertain deletion of the old address leaves the new registration intact. If the new registration was already confirmed, the same trigger can resume without writing when two consecutive checks find only the new address with the expected time and events and the saved secret settings still match. Otherwise, verify both addresses before continuing.

**Recovery after a registration timeout or failed confirmation reads**

1. Keep the workflow, webhook ID, paths and credentials unchanged. Wait for MAX to respond. Check [GET /subscriptions](https://dev.max.ru/docs-api/methods/GET/subscriptions) for both the original and requested addresses.
2. Compare the registration time and events with the workflow's saved state and deployment history. A matching URL alone cannot prove ownership. If you cannot confirm the owner, leave the subscription untouched and contact the bot administrator. This includes older workflows that saved only the URL.
3. If a conflicting registration blocks activation, only its confirmed owner should resolve it. Removing a subscription interrupts delivery. Once the conflict is resolved, activate the same trigger again and verify that one test event starts exactly one execution.

This protection applies to **first activation, changes to an existing registration and moves to a new path**. A timeout during registration may mean that MAX received the request. While n8n retains workflow state, MAX Bridge keeps the unconfirmed address separate from the last saved address. An empty list during automatic reactivation or internal cleanup cannot authorize another registration at either address.

For an unresolved first registration, restarting n8n or unpublishing and republishing the workflow may leave the guard in place. n8n can run only internal cleanup. If activation is still blocked, have the owner confirm that the original address is free and check that a different **Webhook Path** is unused. Set that path on the same trigger, publish and confirm one registration and one execution per test event. Keep the saved workflow data and credentials. If n8n discarded unsaved state, check MAX manually before retrying. An unchanged 0.1.5 subscription can still be restored without a registration request.

Use one unique webhook URL per workflow. A timestamp cannot identify the owner before the first observation or prevent changes between checking and deleting a URL. Keep the original credentials, path, secret and saved workflow data during upgrades. If the node cannot verify a registration, check the address in MAX before changing it or use a new path.

After an unconfirmed removal, a matching signed listener can resume without replacing the registration. If the original registration was unsigned or the path changed, verify ownership before reactivating. Never delete a registration based solely on a matching URL. A signed event may be delayed, so it cannot clear an uncertain removal. Before changing filters, confirm the registered address with the owner and resolve the old registration in MAX. Reactivate once MAX no longer lists it. If activation fails after renaming, restore the original name and check the registration before retrying. An active workflow status alone does not confirm delivery. MAX may retry delivery. For actions that must run once, record processed callback IDs in a persistent store before performing the action.

Automatic secrets are tied to the exact webhook URL. Reactivation at the same address can reuse the secret. Changing the host or path generates a new one. A saved secret with no known address is replaced at registration. Manual secrets remain user-controlled. Keep a backup of the workflow and its static data before changing a live URL.
