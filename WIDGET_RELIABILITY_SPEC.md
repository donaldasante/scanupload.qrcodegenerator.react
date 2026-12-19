# Widget reliability fixes: work order for 0.3.2

For the agent implementing the work. All tasks are in this repository except S-1, which is in `ScanUpload.Mgmt`. The code was read at commit `6110be6` (packages at 0.3.1) on 2026-12-19. Line numbers will drift, so search by method name.

## 1. Summary

| ID | Problem | Where | Priority |
|---|---|---|---|
| W-6 | There are no unit tests, and the pipeline publishes without running any | core, pipeline | P0, do first |
| W-1 | A reconnect can remove files from the widget | core | P1 |
| W-2 | An empty list from the server wipes files that are still stored | core | P1 |
| W-3 | Files are not loaded after a remount, or when their announcement is lost | core | P1 |
| W-4 | The countdown drifts, so an expired QR code stays on screen | core | P1 |
| W-5 | Every failure shows "Cannot create session" | core and five UI packages | P1 |
| W-7 | A file announced before it is stored fails for good after 11.5 seconds | core (used by Uppy) | P2 |
| S-1 | The server answers a failed file lookup with an empty list | `ScanUpload.Mgmt` | P2 |

W-1 to W-4 are all in `packages/core/src/QrCodeGeneratorCore.ts`. They reach React, Vue, Svelte, Angular, vanilla and Uppy through the core package.

### Evidence

Each problem was reproduced by running the real core source against a fake SignalR connection:

| Scenario | Result today |
|---|---|
| A file is announced while the reconnect's list request is running | The new file disappears |
| The widget unmounts and mounts again within the same session | List is `[]`, although the files are stored |
| File at 100%, reconnect, server answers with an empty list | List is `[]` |
| The same, but the server answers with an error (S-1) | The file stays, and the widget shows "connected" |
| File at 40%, connection drops and returns, server list does not hold it yet | List is `[]` and `files-cleared` fires |
| Progress of 100% for a file whose `FileAdded` never arrives | List is `[]` |
| File announced at the start of a 10-second upload, `connectScanUploadFiles` | Delivered |
| The same with a 20-second or 60-second upload | Not delivered; `onError` after 11.5 seconds |
| One timer tick, 60 seconds after the session expired | `secondsRemaining` is 599 and the QR code is still shown |
| Session creation answers 409 | `errorCode` is 409, but no UI package reads it |

**How likely are they?** The ScanUpload phone page sends `FileAdded` only after the upload has succeeded. With that page, the first four rows can happen, but a file at 40% is not yet in the list, and W-7 does not occur. Those cases need another client, or a future change, that announces files earlier.

## 2. Rules

1. **Do not commit, push, publish or create tags.** A push to `master` or `main` runs `azure-pipelines.yml`. That force-pushes to the GitHub mirror, publishes to npm and deploys the demos. Leave the work uncommitted for review.
2. **Do not break the public API.** Customers have these packages in their sites. You may add optional fields, types and exports. Do not rename, remove or change the meaning of existing ones.
3. **Keep the event contract** in `types.ts`. `file-removed` fires only while other files remain. `files-cleared` fires only when the list becomes empty.
4. **Keep working with the current server.** The widget tasks must work with and without S-1, because either may be released first.
5. Change `uploadedFiles` only through `_setState`, because it produces the lifecycle events.
6. No new runtime dependencies. Match the existing style: 4 spaces and comments that explain why.
7. Do not change unrelated code. Report anything else you find.

## 3. What the server does

Taken from the `ScanUpload.Mgmt` repository. S-1 is the only change to make there.

- `GetSessionFiles(sessionId)` must be invoked **with the session ID**. SignalR does not apply the server's default argument.
- It returns only files that are **fully stored**, with `progress: 100`, `status: "uploaded"` and a signed `url`. A file still being uploaded is not in the list.
- It returns an **empty list on failure too**, for example for an expired or unknown session. An empty list therefore does not prove that there are no files. S-1 changes this, but the widget must not rely on it.
- The server does not repeat events that a client missed.
- A file's ID is the same in `FileAdded`, `FileProgress`, `FileRemoved` and `GetSessionFiles`.
- For each file, the phone sends progress over SignalR and then announces the file over HTTP **after** the upload has succeeded. So in every normal upload, `FileProgress` events, including 100%, arrive for an ID the widget does not know yet, followed by `FileAdded`.
- The phone ignores errors when it announces a file. If that request fails, the file is stored but `FileAdded` is never sent.
- The phone can report 100% shortly **before** the server has stored the file, so a finished file may be missing from the list for a few seconds.
- `"uploaded"` is not one of the values in the `UploadedFile.status` type.

Session creation fails with an RFC 7807 body. The specific code is in `title`, except for 429:

| HTTP | `title` | Meaning |
|---|---|---|
| 409 | `UploadSession.TooManyActiveSessions` | The customer has too many open sessions |
| 409 | `UploadSession.DnsNotAllowed` | The website is not on the customer's allowed list |
| 409 | `UploadSession.OriginSchemeNotAllowed` | The website uses HTTP, not HTTPS |
| 409 | `UploadSession.TenantNotActive` | The customer's account is not active |
| 400 | `UploadSession.InvalidOrigin` | The `Origin` header is missing or invalid |
| 400 | `UploadSession.MissingClientId` | No client ID was sent |
| 404 | `UploadSession.TenantNotFound` | Unknown client ID |
| 429 | `Too many requests.` (`code` is `rate_limit_exceeded`) | Rate limit |

**409 does not always mean "too many sessions"**, although the comments in `types.ts` and the core README say so. Use the code, not only the status.

## 4. Tasks

Do W-6 first, so that each fix starts with a failing test.

### W-6 Add unit tests and run them in the pipeline

1. Add **Vitest 4** (`vitest@^4.1.12`) and `jsdom` as development dependencies of `packages/core`. Do not use Vitest 5: it needs Node 22.12 or later, and the pipeline and demo images use Node 20. Choose a `jsdom` version that supports Node 20.19.
2. Add `"test": "vitest run"` to `packages/core/package.json` and `"test": "npm run test --workspace=packages/core"` to the root `package.json`.
3. Put tests in `packages/core/test/`, not `src/`. `tsc` and `vite-plugin-dts` include all of `src`, so tests there would end up in the published type files.
4. Mock `@microsoft/signalr` with a small fake. It needs to record handlers, let a test trigger `onreconnecting`, `onreconnected` and `onclose`, and let a test control each `invoke` answer, including delayed and rejected ones. Mock `fetch` for session creation. Use fake timers.
5. In `azure-pipelines.yml`, add a step that runs `npm test` after the build step and **before** "Configure npm auth". A failing test must stop the publish.

**Done when** `npm test` passes at the root, and `npm pack --dry-run` in `packages/core` lists no test files.

### W-1 Do not lose files during a reconnect

**Cause.** `onreconnected` replaces `uploadedFiles` with the server's answer. Anything not in that answer is removed:

- a file announced while the request was running, because the server built its answer earlier
- a file that is not fully stored yet

The removal event also makes `connectScanUploadFiles` and Uppy drop their copies. `FileProgress` cannot bring a file back, because it only updates files already in the list.

**Change.** Move the resync out of `onreconnected` into one private method, for example `_syncSessionFiles()`, and merge instead of replacing:

| File | Action |
|---|---|
| In both lists | Take the server's fields, set `progress: 100` and `status: 'success'`, and keep the local `thumbnailBase64` if there is one |
| Only on the server | Add it, with the same `progress` and `status` |
| Only local, progress below 100 | Keep it unchanged |
| Only local, progress 100 | Keep it for now, then follow the removal rule in W-2 |

Keep the existing order of local files and add new ones at the end. Apply the result in a single `_setState`.

Also handle these cases:

- **Read the local list when the answer arrives,** not when the request was sent. Live events may have changed it in between.
- **Do not bring back removed files.** `FileRemoved`, `FilesCleared` and `sessionReset` can arrive while a request is running. Keep a set of IDs removed in this session and skip them. Use a counter that increases on `FilesCleared` and `sessionReset`. If it changed during the request, discard the answer and ask once more. If `FileAdded` arrives again for a removed ID, take it out of the set.
- **Ignore outdated answers.** Keep the existing check that the connection and the session are still the current ones.
- **Set `isConnected: true` before the sync, not after it.** A slow or failed sync must not leave the widget showing "disconnected".
- If the request fails, keep the local list, as today.
- Run one sync at a time. If another is requested meanwhile, run one more when the first ends.
- Clear the new sets, counters and timers in `_deleteCurrentSession()` and `dispose()`.

**Done when** a file announced during the request is kept, and a file at 40% is still listed after a reconnect and then reaches 100%. Neither case fires `files-cleared` or `file-removed`.

### W-2 Do not treat an empty answer as "no files"

**Cause.** The server sends `[]` both for errors and for an empty session (section 3).

**Change.** Never remove a file because of an **empty** list. For a finished local file that is missing from a **non-empty** list:

1. Keep it and ask again after 5 seconds.
2. Remove it only if the second list is also non-empty and still does not contain it.

The second check covers files that reached 100% just before the server stored them.

**Accepted limit.** If someone deletes the only file while the widget is disconnected, it stays listed until the session ends. The same applies to an unfinished file that was cancelled during the drop. Showing a deleted file is less harmful than hiding a real one. Record this in a code comment.

**Done when** the tests in section 5 for empty lists, confirmed removals and late storage pass.

### W-3 Fetch files that were missed

**Cause.** Files are only fetched in `onreconnected`. Two cases are not covered:

- **First connection or remount.** `start()` can reuse a cached session, for example after a component unmounts and mounts again. Closing the old connection clears the list, and nothing loads it again. The comment on `ScanUploadFileOrigin` mentions a "first sweep after connecting", but it does not exist.
- **Lost announcement.** The phone's announcement request failed, so `FileAdded` never arrives although the file is stored.

**Change**

1. Call `_syncSessionFiles()` after every successful `connection.start()`, in both `start()` and `retrySession()`. Do not wait for it before setting `isConnected`.
2. In the `FileProgress` handler, when progress is 100 or more and the ID is unknown and was not removed, **wait 2 seconds**. If `FileAdded` has still not arrived, start a sync for that ID. If the file is still missing, try again after 1, 3 and 8 more seconds, then stop. That is four requests at most per ID. Without the first wait, every normal upload would cause a needless request (see section 3). Handle repeated 100% events for one ID only once.
3. Ignore progress below 100 for unknown IDs, because the file's name is not known yet.

**Event origin**

- Files found by a sync after connecting or reconnecting: `'restored'`, as today.
- A file found because its own live progress reached 100%: `'live'`.
- Reset `_restoring` after each use, as `_emitFileEvents` does now.

**Documentation.** The core README tells consumers to ignore files with origin `'restored'`. Such a file may be one the consumer has never seen, so following that advice loses it. Change the README, the comment in `types.ts` and the `onFileAvailable` comments in the UI packages to say: `'restored'` files can be new, so use `file.id` to detect duplicates. Keep the values themselves.

**Done when** a file stored before the connection opens appears after `start()`, a file whose `FileAdded` never arrives appears after its 100% event, and a normal upload causes no extra request.

### W-4 Base the countdown on the real expiry time

**Cause.** `_startCountdown` subtracts 1 on each `setInterval` tick. Browsers slow timers in background tabs and stop them during sleep, so the countdown falls behind and the QR code outlives its session.

**Change**

1. On each tick, calculate `Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000))` from `state.expiresAt`. Do not use `performance.now()`, which can stop during sleep.
2. Call `_setState` only when the number changes, so that subscribers are not notified without reason.
3. Check the time immediately when the page becomes active again: listen for `visibilitychange` (when visible) and `pageshow`. Use the same code as the tick.
4. Only add the listeners when `document` and `window` exist, because the core supports server rendering. Add them once and remove them when the countdown stops.
5. Move the code that runs at zero into one method, so that the tick and the listeners cannot both run it. Keep the `_autoResession`, `_autoResessionInFlight` and `_disposed` behaviour.

`_startCountdown(ttlSeconds)` is also called on remount. `expiresAt` is already set by then, so do not recalculate it.

**Done when** moving the clock 60 seconds past expiry and then firing either one tick or `visibilitychange` ends the session exactly once, for both values of `autoResession`.

### W-5 Show what went wrong

**Cause.** All five UI packages show "Cannot create session" whenever `state.retry` is true. They show it even for normal expiry, because their `autoResession` default is `false`.

**Core**

1. Add an optional field to `QrCodeGeneratorState`. Optional keeps existing typed mocks valid.

   ```ts
   export type ScanUploadRetryReason =
       | 'too-many-sessions'
       | 'rate-limited'
       | 'origin-not-allowed'
       | 'unavailable'
       | 'expired'
       | 'ended'
       | 'connection'
       | 'unknown';

   /** Why `retry` is true. `null` when there is nothing to retry. */
   retryReason?: ScanUploadRetryReason | null;
   ```

2. Set it wherever `retry` becomes true, and set it to `null` wherever `retry` becomes false:

   | Cause | Reason |
   |---|---|
   | `TooManyActiveSessions`, or 409 with no readable code | `too-many-sessions` |
   | 429 | `rate-limited` |
   | `DnsNotAllowed`, `OriginSchemeNotAllowed`, `InvalidOrigin` | `origin-not-allowed` |
   | `TenantNotActive`, `TenantNotFound`, `MissingClientId` | `unavailable` |
   | Countdown reached zero with `autoResession: false` | `expired` |
   | Server sent `sessionDisconnected` | `ended` |
   | Session created, but SignalR could not connect | `connection` |
   | Session request failed without an HTTP answer | `connection` |
   | Anything else | `unknown` |

3. `retrySession()` sets `retry: true` again when no connection was created. That must not overwrite the reason set by `_handleSessionCreateError`.
4. Leave `errorCode` as it is, and correct its comment in `types.ts` and the README: 409 has several causes.
5. Export a function `getRetryMessage(state)` from the core, so that all packages use the same text:

   | Reason | Text |
   |---|---|
   | `too-many-sessions` | Too many uploads are open on this site right now. Try again in a few minutes. |
   | `rate-limited` | Too many attempts. Wait a moment, then try again. |
   | `origin-not-allowed` | This website is not allowed to start uploads. Please contact the site owner. |
   | `unavailable` | Uploads are not available on this website. Please contact the site owner. |
   | `expired` | This code has expired. Get a new one to continue. |
   | `ended` | This upload session has ended. Start a new one to continue. |
   | `connection` | Could not connect. Check your internet connection and try again. |
   | `unknown`, `null` or missing | Could not start an upload session. Please try again. |

   Never show the server's `detail` text, because it contains customer IDs.

6. Fix error parsing in `apiClient.ts`. `postData` calls `response.json()` and, if that fails, `response.text()`. The body has already been read, so the second call throws and the status is lost. An HTML 502 page therefore becomes "Network error occurred". Read the text once, then try `JSON.parse`.

Do not show a wait time for 429. The server does not expose `Retry-After` to other websites, so the browser cannot read it.

**UI packages**

| Package | File |
|---|---|
| React | `packages/react/src/QrCodeGenerator.tsx` |
| Vue | `packages/vue/src/QrCodeGenerator.vue` |
| Svelte | `packages/svelte/src/QrCodeGenerator.svelte` |
| Angular | `packages/angular/src/qr-code-generator.component.ts` |
| Vanilla | `packages/vanilla/src/QrCodeGeneratorElement.ts` |

In each one:

- Replace "Cannot create session" with `getRetryMessage(state)`.
- Add `role="alert"` to the message and `aria-label="Try again"` to the icon-only retry button.
- Keep the class names, because customers may style them.
- Check that the longest message fits at every `size`. Centre the text and add side padding if needed. The CSS files differ between packages, so edit each one.

**Vanilla only.** `_render` updates the overlay only when `loading` or `retry` changes. Also compare `retryReason`, or the old text stays when the cause changes. Set the text with `textContent`, not `innerHTML`.

**Done when** each cause shows its own text in all five packages, and an HTML 502 response gives `errorCode: 502`.

### W-7 Wait for a file that is still uploading

**Cause.** `connectScanUploadFiles` downloads a file as soon as it has a URL. The server adds the URL when the file is announced, even if it is not stored yet, and answers 404 until it is. After six attempts in 11.5 seconds the file is marked as failed. Nothing retries it until the application calls `retryFailed()`.

The ScanUpload phone page does not trigger this today (section 1). This task protects other clients and future changes.

**Change,** in `packages/core/src/fileBridge.ts` and `toFile.ts`:

1. Give the error for a failed download an optional `status` property, so that the bridge can recognise a 404 without reading the message.
2. When the attempts run out with a **404** and the file's current `progress` is a number below 100, put the file in a new "waiting" state. Do not call `onError` or add it to `failed`. Take `progress` from `core.getState()`, because the copy the download started with is out of date.
3. When progress reaches 100, download it again with a full set of attempts, using the current file object from the core state.
4. If the progress of a waiting file does not change for 60 seconds, treat it as failed, as today. A stalled upload must not disappear without an error.
5. Include waiting files in `isTracked`, `forget`, `handleCleared`, `retryFailed` and `disconnect`, and clear their timers there.

**Do not hold back the first download until progress is 100.** Some clients announce a finished file with an old progress value, and those work today. For the same reason, do not only raise the number of attempts: that sends more requests without fixing long uploads.

All other failures keep their current behaviour. Update "Transient 404s are expected" in the core and Uppy READMEs.

**Done when** a file announced at the start of a 60-second upload is delivered once, without `onError`.

### S-1 Server: report a failed file lookup as an error

**Repository:** `ScanUpload.Mgmt`. **File:** `src/ScanUpload.Hub.Api/Hubs/UploadNotificationHubBase.cs`, method `GetSessionFiles`.

Other work is in progress in that repository. Run `git status` first, change only the files this task needs, and do not stage, revert or reformat anything else. Follow the rules in section 1 of its `docs/backend-improvement-plan.md`, and report S-1 separately from the widget work.

**Cause.** When the query fails, the method returns `[]`. It fails when the session is unknown, has expired, or is in the `Error` or `Archived` state. Widgets read `[]` as "there are no files" and clear their list.

**Change**

1. If `result.IsSuccess` is false, throw `new HubException("The session files are not available.")` instead of returning `[]`. Use this fixed text. Do not include the session ID or the error description.
2. Log the error code at Information level, without the session ID. An expired session is normal, so do not log it as an error.
3. Keep returning an empty list when the lookup succeeds and the session has no files.
4. Do not change the method's name, parameters or successful result.

**Why this is safe for existing clients.** A `HubException` fails only that one call and keeps the connection open. Version 0.3.1 of the widget catches it, keeps its files and still shows "connected" (reproduced, section 1). The WordPress plugin ignores it too. The method is on the base class, so the older `/notification-hub/upload` hub changes as well. No client of that hub calling this method was found in the sibling repositories, but customers may have their own. Mention this in the release notes.

**What it does not fix.** It helps only when the lookup fails. The other causes of lost files in W-1 and W-3 are in the widget, so customers still need version 0.3.2.

**Tests,** in `tests/ScanUpload.IntegrationTests`, using a real SignalR client against `HubApiFactory`. This needs `Microsoft.AspNetCore.SignalR.Client` as a test-only package:

- a session with a stored file returns that file
- a session without files returns an empty list, not an error
- a session that expires **after** connecting causes a `HubException` with the fixed text, and the connection stays open

An expired session cannot open a connection at all, so the test must connect first.

**Done when** these tests pass, together with the existing unit and integration tests.

## 5. Required tests

All in `packages/core/test/`. The tests for S-1 are listed with that task.

**Reconnect (W-1, W-2)**
1. A file at 40% missing from the server's list stays, then reaches 100%. No removal event fires.
2. A local file that the server has stored becomes 100% and `success`, and keeps its thumbnail.
3. A finished file survives an empty list.
4. A finished file missing from two non-empty lists is removed after the second one. `file-removed` fires once.
5. A finished file missing from the first list but present in the second stays.
6. `FileRemoved` during a request: the file does not come back.
7. `FilesCleared` during a request: the old answer is discarded.
8. `FileAdded` during a request: the new file is kept, although the answer does not contain it.
9. A rejected request keeps the list, and `isConnected` is true.
10. An answer that arrives after `retrySession()` or `dispose()` changes nothing.

**Missed files (W-3)**

11. A file already on the server appears after `start()` with origin `'restored'`.
12. Dispose followed by `start()` with a cached session loads its files again.
13. A progress event of 100% for an unknown ID adds the file with origin `'live'`, including when only a later try finds it.
14. An unknown ID that never appears causes four requests at most. A 100% event followed by `FileAdded` within 2 seconds causes none.
15. A late 100% event for a removed file does not add it.
16. `connectScanUploadFiles` forwards a file once, even after several reconnects.

**Countdown (W-4)**

17. After a clock jump past expiry, one tick ends the session.
18. `visibilitychange` ends an expired session without waiting for a tick.
19. A tick and `visibilitychange` together create only one new session when `autoResession` is true.
20. `dispose()` removes the listeners and timers.
21. The core can be created and disposed without `window` and `document`.

**Errors (W-5)**

22. Every row of the reason table gives the right `retryReason`.
23. `retryReason` is `null` again after a successful retry.
24. An HTML error body keeps its HTTP status.
25. `getRetryMessage` returns the default text when `retryReason` is missing.

**Long uploads (W-7)**

26. A file announced at the start of a 60-second upload is delivered once, and `onError` is not called.
27. A waiting file whose progress stops for 60 seconds calls `onError` once, and `retryFailed()` then works.
28. A file with progress below 100 that is already stored is downloaded at once.
29. A file at 100% that keeps answering 404 fails after six attempts, as today.
30. A waiting file that is removed or cleared, or whose bridge is disconnected, is not downloaded later.

## 6. Version and checks

1. Set all eight workspaces under `packages/` to **0.3.2**: the seven published packages and `demo-seo`. The six demos under `examples/` keep their own version (0.0.2), whatever the root README says. Move every internal `^0.3.1` range to `^0.3.2` in both folders, including the **peer dependency** on core in `packages/uppy`. This is required because the UI packages import `getRetryMessage`, which 0.3.1 does not have. Commit `3fa2f83` shows the files to change.
2. Run `npm install` to update `package-lock.json`. Confirm that only the version changes and the new test tools appear in its diff.
3. Update the state description and the origin advice in `packages/core/README.md`.

For the widget, run from the root of this repository:

```bash
npm ci
npm run lint
npm run build
npm test
npm run smoke --workspace=packages/uppy
npm audit
npm run build --workspaces --if-present
```

For S-1, run from the root of `ScanUpload.Mgmt` (the integration tests need Docker):

```bash
dotnet build ScanUpload.sln -c Release
dotnet test ScanUpload.sln -c Release
```

Finally, check by hand in the React and vanilla demos:

- Upload two files from a phone. While the second is uploading, turn the computer's network off for about 10 seconds, then on again. Both files must be listed at the end.
- Upload a file, then hide and show the widget without reloading the page. The file must still be listed.
- Leave the tab in the background until the session expires, then return. The old QR code must not be usable.
- Check the error messages at `small` and `xlarge`.

If you cannot run one of these checks, say so in your report.

## 7. Not part of this work

Report on these, but do not change them:

- The connected logo stays green during a short drop, because `onreconnecting` runs once per drop and only reports "disconnected" after several.
- With `autoResession: true`, a background tab keeps creating sessions for as long as it is open.
- Widget text cannot be translated.

## 8. Report when finished

List, for each task, what changed and which tests cover it. Include the output summary of each command in section 6, anything you could not check, and any place where you did something different from this document and why. Leave everything uncommitted in both repositories for review.
