# DSH Go Four Management Features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add local usage/cost reporting, reply-version tree/diff, permission/tool/plugin audit, and manual storage management to DSH Go.

**Architecture:** Keep the existing Flutter native UI, Dart client, and bridge/engine boundaries. Bridge modules own local JSONL records (usage, audit); app state aggregates and renders; storage cleanup extends the r25 service and page with selectable retained items and structured deletion adapters.

**Tech Stack:** Flutter/Dart, Riverpod, Node.js bridge tests (`node --test`), Python l10n/injection scripts, JSONL local storage.

**Spec:** `docs/superpowers/specs/2026-12-22-dsh-go-four-features-design.md`

## Global Constraints

- Baseline is DSH Go 2.2.0-r25 (`_rp` main `54f4873`); no long-term memory management.
- Collect only local App + local engine data; no remote-host collection.
- Cost is an estimate from known pricing only; unpriced models show tokens only.
- Audit must never store chat text, tool arguments/output, keys, tokens, or cookies.
- Storage cleanup is manual only: no timers, thresholds, low-space auto-delete, or auto-clean rules.
- New strings go in `app/lib/l10n/parts/*_{zh,en,ja,ko,ru,es}.arb`; run `python3 app/tool/l10n_merge.py`.
- Do not edit generated files (`app/lib/l10n/gen/`, `app/build/`, etc.) or create external PRs.
- Stage only explicit paths; do not commit or push unless the execution handoff says so.
- Any new bridge file must be added to `scripts/inject-plugins.py` and included in the rootfs digest; bump `runtimeVersion`.

## Review Focus

1. Bridge route absent/503: UI must show “unavailable/unknown”, not zero usage or empty audit as proof.
2. Malformed or partially written JSONL: skip bad lines, surface skipped count, never crash the page.
3. Timezone/mtime boundaries: day/month grouping and storage “older than N days” use the declared local/mtime rules.
4. File disappears, is locked, or permission fails during storage scan/delete: report partial failure and never count failed bytes as freed.
5. Deleting a skill/plugin/backup while its manager is busy or unavailable: keep the item, show the stable reason, do not raw-delete around the manager.

---

### Task 1: Bridge usage records store and route

**Files:**
- Create: `runtime/bridge/dsh-go-bridge/lib/usage-records.js`
- Modify: `runtime/bridge/dsh-go-bridge/lib/index.js`
- Create: `runtime/tests/usage-records.test.mjs`

**Interfaces:**
- Consumes: bridge request helpers `readBody(req, limit)`, `send(res, status, body)`.
- Produces: `createUsageRecords(ctx, { readBody, send, root = defaultRoot() }) -> { append(record), list(query), handle(req, res, path) }`.
- Route: `GET/POST /dsh-go/v1/usage/records`; file `$DSH_HOME/dsh-app/usage/usage.v1.jsonl`.
- Record fields: `v`, `id`, `at`, `sessionId?`, `turnId?`, `provider?`, `model`, `uncachedInput`, `cacheRead`, `cacheWrite`, `output`, `source`.

- [ ] **Step 1: Write the failing bridge test**

```js
test('append/list usage records with time and model filters', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'usage-rec-'));
  const store = createUsageRecords({}, { readBody: async () => Buffer.from(''), send: () => {}, root: dir });
  await store.append({ at: '2026-12-22T03:00:00.000Z', model: 'deepseek-flash', uncachedInput: 10, cacheRead: 2, cacheWrite: 0, output: 5, source: 'chat' });
  await store.append({ at: '2026-12-21T03:00:00.000Z', model: 'other', uncachedInput: 1, cacheRead: 0, cacheWrite: 0, output: 1, source: 'chat' });
  const rows = await store.list({ from: '2026-12-22T00:00:00.000Z', model: 'deepseek-flash' });
  assert.deepEqual(rows.map(r => r.model), ['deepseek-flash']);
  assert.equal(rows[0].uncachedInput, 10);
});
```

- [ ] **Step 2: Run test and verify failure**

Run: `node --test runtime/tests/usage-records.test.mjs`
Expected: FAIL because `usage-records.js` / `createUsageRecords` does not exist.

- [ ] **Step 3: Implement `usage-records.js` and wire `index.js`**

- Add `defaultUsageRoot()` using `process.env.DSH_HOME ?? join(homedir(), '.dsh')`, then `dsh-app/usage`.
- `append` validates finite non-negative token ints, non-empty model, ISO `at` (default now), adds `v:1` and random UUID `id` when absent, appends one JSON line with `fs.appendFile`.
- `list` reads the JSONL, skips malformed lines, filters `at` by ISO `from`/`to`, exact `model`, and applies `limit` (default 500, max 5000).
- `handle`: GET query params `from,to,model,limit` returns `{records}`; POST body one record returns `{record}`; other methods 405; invalid body 400; path not matched returns `false`.
- In `index.js`, lazy-import `createUsageRecords` like `session-deletion.js`, add capability `usage-records`, and dispatch `${PREFIX}/v1/usage/records` before session deletion.

- [ ] **Step 4: Run test and verify pass**

Run: `node --test runtime/tests/usage-records.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add runtime/bridge/dsh-go-bridge/lib/usage-records.js runtime/bridge/dsh-go-bridge/lib/index.js runtime/tests/usage-records.test.mjs
git commit -m "feat: add local usage records bridge route"
```

---

### Task 2: Usage client, aggregation, and settings page

**Files:**
- Create: `packages/dsh_client/lib/src/usage_records_api.dart`
- Modify: `packages/dsh_client/lib/dsh_client.dart` (export)
- Create: `app/lib/state/usage_records_state.dart`
- Create: `app/lib/ui/settings/usage_cost_page.dart`
- Modify: `app/lib/ui/settings/index/spots.dart`, `app/lib/ui/settings/index/settings_pages.dart`, `app/lib/ui/settings/settings_screen.dart`
- Create: `app/lib/l10n/parts/usage_cost_{zh,en,ja,ko,ru,es}.arb`; modify `search_*.arb`
- Modify: `app/test/settings/index/index_sync_test.dart` (add usageCost page check)
- Create: `packages/dsh_client/test/usage_records_api_test.dart`, `app/test/state/usage_records_state_test.dart`, `app/test/settings/usage_cost_page_test.dart`

**Interfaces:**
- Consumes: bridge `/dsh-go/v1/usage/records`; existing `TokenPricing` / `estimateCost` in `app/lib/state/usage_state.dart`.
- Produces:
  - `UsageRecord` model in `usage_records_api.dart` with fields matching Task 1.
  - `extension UsageRecordsApi on DshClient { Future<List<UsageRecord>> listUsageRecords({DateTime? from, DateTime? to, String? model}); }`
  - `UsageAggregate`, `UsageReport`, `UsageReport aggregateUsage(List<UsageRecord> records, {required bool monthly, required DateTime now, required Map<String, TokenPricing> pricing})` in `usage_records_state.dart`.
  - `usageRecordsProvider` (`FutureProvider.autoDispose<List<UsageRecord>>`), `usageReportProvider` (`FutureProvider.autoDispose.family<UsageReport, bool>` for day/month).

- [ ] **Step 1: Write failing tests**

`packages/dsh_client/test/usage_records_api_test.dart`:
- Fake carrier answers `GET /dsh-go/v1/usage/records` with two records; assert `listUsageRecords(from: DateTime.utc(2026, 12, 22), model: 'deepseek-flash')` sends encoded query and parses fields.
- Assert non-200/404 throws stable `DshRemoteException('unavailable', 'usage records unavailable')`.

`app/test/state/usage_records_state_test.dart`:
- Two records on same local day/month and different models; assert token sums, record count, and known-price cost equals `estimateCost`.
- Unknown model: `cost == null`, `unpriced == 1`, tokens still counted.

- [ ] **Step 2: Run tests and verify failure**

Run: `(cd packages/dsh_client && dart test test/usage_records_api_test.dart)` and `(cd app && flutter test test/state/usage_records_state_test.dart)`
Expected: FAIL (missing API/state).

- [ ] **Step 3: Implement client API and aggregation**

- In `usage_records_api.dart`, use `DshHttpCarrier` like `session_deletion_api.dart`; GET `${bridge}/dsh-go/v1/usage/records` with query params; parse `records`.
- In `usage_records_state.dart`, group by local day (`YYYY-MM-DD`) or month (`YYYY-MM`) using `record.at.toLocal()`, then by `model`; sum `uncachedInput/cacheRead/cacheWrite/output`; compute cost only when `pricing['provider/model']` exists; keep `unpriced` count otherwise.
- `usageRecordsProvider` reads `activeConnectionProvider.value`; no DSH connection returns `const []`; errors propagate to the page.

- [ ] **Step 4: Implement settings page and registration**

- `UsageCostPage` (`AppPage.list`): day/month toggle, date-range picker, total token card, estimated cost / unpriced count, model groups expandable to records; empty/error/loading states with keys `usage-cost-empty`, `usage-cost-error`, `usage-cost-total`, `usage-cost-model-*`.
- Add `SettingsPageId.usageCost` and `SettingsPageMeta` (title `usageCostTitle`, group `_general`, keyword `searchKwUsageCost`, link `usage-cost`), add `settingsPage` switch and a `SettingsTile` in `SettingsScreen` general section.
- Add six-locale keys: `usageCostTitle`, `usageCostDay`, `usageCostMonth`, `usageCostTotalTokens`, `usageCostEstimated`, `usageCostUnpriced`, `usageCostNoRecords`, `usageCostLoadFailed`, `usageCostModel`, `usageCostDetails`, `usageCostInput`, `usageCostCacheRead`, `usageCostCacheWrite`, `usageCostOutput`, `usageCostRecords`; add `searchKwUsageCost`.

- [ ] **Step 5: Run tests and l10n check**

Run: `(cd packages/dsh_client && dart test test/usage_records_api_test.dart)`, `(cd app && flutter test test/state/usage_records_state_test.dart test/settings/usage_cost_page_test.dart)`, `python3 app/tool/l10n_merge.py --check`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/dsh_client/lib/src/usage_records_api.dart packages/dsh_client/lib/dsh_client.dart packages/dsh_client/test/usage_records_api_test.dart app/lib/state/usage_records_state.dart app/lib/ui/settings/usage_cost_page.dart app/lib/ui/settings/index/spots.dart app/lib/ui/settings/index/settings_pages.dart app/lib/ui/settings/settings_screen.dart app/lib/l10n/parts/usage_cost_*.arb app/lib/l10n/parts/search_*.arb app/test/state/usage_records_state_test.dart app/test/settings/usage_cost_page_test.dart app/test/settings/index/index_sync_test.dart
git commit -m "feat: add usage and estimated cost panel"
```

---

### Task 3: Reply version tree model and line diff

**Files:**
- Modify: `app/lib/state/reply_versions_state.dart`
- Create: `app/lib/state/reply_version_tree.dart`
- Create: `app/lib/state/reply_diff.dart`
- Create: `app/test/state/reply_version_tree_test.dart`, `app/test/state/reply_diff_test.dart`

**Interfaces:**
- Consumes: existing `ReplyVersion` typedef and `_ReplyFork` map in `ReplyVersionsState`.
- Produces:
  - `factory ReplyVersionsState.fromJson(HostRef host, Object? raw)` (public wrapper for the existing `_fromJson`), `List<String> get rootSessionIds`, and `List<ReplyVersion> childrenOf(String sessionId)` on `ReplyVersionsState`.
  - `ReplyVersionNode` (`version`, `children`, `readable`) and `ReplyVersionNode buildReplyVersionTree(ReplyVersionsState state, {required String rootSessionId, Set<String>? availableSessionIds})` in `reply_version_tree.dart`.
  - `enum ReplyDiffOp { equal, insert, delete }`, `class ReplyDiffLine { final ReplyDiffOp op; final String text; }`, `List<ReplyDiffLine> diffReplyLines(String a, String b)` in `reply_diff.dart`.

- [ ] **Step 1: Write failing tests**

```dart
test('tree keeps multi-level forks and marks unavailable leaves', () {
  final state = ReplyVersionsState.fromJson(HostRef.local, {
    'forks': [
      {'parentSessionId': 'root', 'parentPromptSeq': 1, 'childSessionId': 'child', 'childPromptSeq': 2},
      {'parentSessionId': 'child', 'parentPromptSeq': 2, 'childSessionId': 'leaf', 'childPromptSeq': 3},
    ],
  });
  final tree = buildReplyVersionTree(state, rootSessionId: 'root', availableSessionIds: {'root', 'child'});
  expect(tree.children.single.children.single.readable, isFalse);
});

test('line diff reports equal, insert and delete', () {
  expect(diffReplyLines('a\nb', 'a\nc\nb').map((e) => e.op), [ReplyDiffOp.equal, ReplyDiffOp.insert, ReplyDiffOp.equal]);
});
```

- [ ] **Step 2: Run tests and verify failure**

Run: `(cd app && flutter test test/state/reply_version_tree_test.dart test/state/reply_diff_test.dart)`
Expected: FAIL (missing files/methods).

- [ ] **Step 3: Implement tree/diff**

- Add `ReplyVersionsState.fromJson` (delegating to `_fromJson`), `rootSessionIds` (unique roots from `_roots`) and `childrenOf` (forks whose parent session matches, preserving insertion order) to `ReplyVersionsState`.
- `buildReplyVersionTree` recursively builds nodes; a missing/unavailable session yields `readable: false` but keeps children.
- `diffReplyLines` implements LCS line diff; preserve empty final line behavior and return `equal` for identical input.

- [ ] **Step 4: Run tests and verify pass**

Run: `(cd app && flutter test test/state/reply_version_tree_test.dart test/state/reply_diff_test.dart)`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/lib/state/reply_versions_state.dart app/lib/state/reply_version_tree.dart app/lib/state/reply_diff.dart app/test/state/reply_version_tree_test.dart app/test/state/reply_diff_test.dart
git commit -m "feat: derive reply version tree and line diff"
```

---

### Task 4: Reply version transcript reader and tree UI

**Files:**
- Create: `app/lib/state/reply_version_text.dart`
- Create: `app/lib/ui/chat/reply_version_tree_page.dart`
- Modify: `app/lib/ui/chat/chat_list.dart` (version navigation entry)
- Modify: `app/lib/l10n/parts/chat_{zh,en,ja,ko,ru,es}.arb`
- Create: `app/test/chat/reply_version_tree_test.dart`

**Interfaces:**
- Consumes: `DshClient.history(sessionId, throughSeq: 42, maxMessages: 500)` and `SessionLogEvent` (`user/message`, `assistant/message`); `ReplyVersion`/`ReplyVersionsState`/`buildReplyVersionTree`/`diffReplyLines`.
- Produces:
  - `class ReplyVersionText { final String prompt; final String reply; final bool truncated; }`
  - `abstract interface class ReplyVersionTranscriptSource { Future<ReplyVersionText?> read(ReplyVersion version, {int? throughSeq, int maxChars = 20000}); }`
  - `class HostReplyVersionTranscriptSource implements ReplyVersionTranscriptSource` (uses `DshClient.history(sessionId, throughSeq: throughSeq ?? (1 << 30), maxMessages: 500)`; reads the event at `promptSeq`, next assistant message, extracts text content blocks, truncates at `maxChars`).
  - `ReplyVersionTreePage` showing tree nodes, selecting two versions, and side-by-side `ReplyDiffLine` rows.

- [ ] **Step 1: Write failing tests**

`app/test/chat/reply_version_tree_test.dart`:
- Fake transcript source returns prompt/reply for `root` and `child`; pump tree page with a fake `ReplyVersionsState`; tap two nodes and assert diff rows and `ReplyDiffOp.insert/delete` text.
- Missing session source returns null; assert “会话内容不可用” and tree node remains.

- [ ] **Step 2: Run test and verify failure**

Run: `(cd app && flutter test test/chat/reply_version_tree_test.dart)`
Expected: FAIL (missing page/reader).

- [ ] **Step 3: Implement reader and page**

- `HostReplyVersionTranscriptSource.read`: call `history(sessionId, throughSeq: throughSeq ?? (1 << 30), maxMessages: 500)`; extract text from `event.data['message']['content']` blocks where `type == 'text'`; use the `user/message` at `promptSeq` and the next `assistant/message` after it; truncate at `maxChars`.
- Extract text from `event.data['message']['content']` blocks where `type == 'text'`; for user prompt, use `user/message` content text; for reply, use the next `assistant/message` after the prompt seq.
- In `chat_list.dart`, add a small tree/compare button next to `_VersionNavigation` arrows; open `ReplyVersionTreePage(sessionId, promptSeq)`.
- Add l10n keys `chatReplyVersionTree`, `chatReplyVersionCompare`, `chatReplyVersionUnavailable`, `chatReplyVersionTruncated` in six chat ARB files.

- [ ] **Step 4: Run tests and l10n check**

Run: `(cd app && flutter test test/chat/reply_version_tree_test.dart)`, `python3 app/tool/l10n_merge.py --check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/lib/state/reply_version_text.dart app/lib/ui/chat/reply_version_tree_page.dart app/lib/ui/chat/chat_list.dart app/lib/l10n/parts/chat_*.arb app/test/chat/reply_version_tree_test.dart
git commit -m "feat: add reply version tree and side-by-side diff"
```

---

### Task 5: Bridge audit log and engine event wiring

**Files:**
- Create: `runtime/bridge/dsh-go-bridge/lib/audit.js`
- Modify: `runtime/bridge/dsh-go-bridge/lib/index.js`
- Create: `runtime/tests/audit.test.mjs`

**Interfaces:**
- Consumes: existing `ctx.on('session/event', (session, event) => { usage.observe(event); audit.observeEngineEvent(event, session.id); })` hook in `index.js`, plus `ctx.on('plugin-manager/changed', handler)` if present.
- Produces:
  - `createAuditLog(ctx, { readBody, send, root = defaultAuditRoot(), now = Date.now, randomId = randomUUID }) -> { append(event), list(query), handle(req, res, path) }`.
  - Routes: `GET/POST /dsh-go/v1/audit/events`, `GET /dsh-go/v1/audit/export`.
  - Event fields exactly from spec; no payload/arguments/text fields.
  - `observeEngineEvent(event, sessionId)` helper maps `tool/call` → `tool.run` outcome `ok`/`failed` with tool name/duration, `approval/decided` → `permission` `approval`, `permission/preset` → `permission` `preset`, `plugin-manager/changed` → `plugin` `install|enable|disable|remove`; only fixed metadata.

- [ ] **Step 1: Write failing audit test**

```js
test('audit appends, filters, deduplicates and exports JSONL', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'audit-'));
  const audit = createAuditLog({}, { readBody: async () => Buffer.from(''), send: () => {}, root: dir });
  const event = { id: 'e1', at: '2026-12-22T03:00:00.000Z', source: 'engine', category: 'tool', action: 'tool.run', outcome: 'ok', tool: 'bash', summary: 'bash ok' };
  await audit.append(event);
  await audit.append(event);
  const rows = await audit.list({ category: 'tool', from: '2026-12-22T00:00:00.000Z' });
  assert.equal(rows.length, 1);
  assert.match(await audit.export({ category: 'tool' }), /"tool":"bash"/);
});
```

- [ ] **Step 2: Run test and verify failure**

Run: `node --test runtime/tests/audit.test.mjs`
Expected: FAIL (missing module).

- [ ] **Step 3: Implement audit module and wire events**

- `append` rejects unknown fields (whitelist: `v,id,at,source,category,action,outcome,sessionId,tool,plugin,version,durationMs,errorCode,summary`), adds `v:1`, `id`/`at` defaults, deduplicates by id in memory and on disk, writes monthly `audit-YYYY-MM.jsonl`.
- `list` supports `from,to,category,outcome,query,limit`; skips malformed lines.
- `export` returns JSONL text for the same filter with a header-free body; `handle` sets `content-type: application/x-ndjson` for export.
- In `index.js`, lazy-import `createAuditLog`, add capability `audit-log`, dispatch audit routes, and call `audit.observeEngineEvent(event, sessionId)` inside the existing `session/event` listener. Also subscribe to `plugin-manager/changed` if the context exposes it.
- Do not record `event.data` payloads; build `summary` from fixed strings only.

- [ ] **Step 4: Run test and verify pass**

Run: `node --test runtime/tests/audit.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add runtime/bridge/dsh-go-bridge/lib/audit.js runtime/bridge/dsh-go-bridge/lib/index.js runtime/tests/audit.test.mjs
git commit -m "feat: add local permission and operation audit log"
```

---

### Task 6: Audit client, settings page, and export

**Files:**
- Create: `packages/dsh_client/lib/src/audit_api.dart`
- Modify: `packages/dsh_client/lib/dsh_client.dart` (export)
- Create: `app/lib/state/audit_state.dart`
- Create: `app/lib/ui/settings/audit_page.dart`
- Modify: `app/lib/ui/settings/index/spots.dart`, `app/lib/ui/settings/index/settings_pages.dart`, `app/lib/ui/settings/settings_screen.dart`, `app/lib/ui/features/permission_page.dart` (link)
- Create: `app/lib/l10n/parts/audit_{zh,en,ja,ko,ru,es}.arb`; modify `search_*.arb`
- Modify: `app/test/settings/index/index_sync_test.dart` (add audit page check)
- Create: `packages/dsh_client/test/audit_api_test.dart`, `app/test/state/audit_state_test.dart`, `app/test/settings/audit_page_test.dart`

**Interfaces:**
- Consumes: `/dsh-go/v1/audit/events` and `/dsh-go/v1/audit/export`; existing `DshHttpCarrier`, `FilesChannel`/share helper for export.
- Produces:
  - `AuditEvent` model and `extension AuditApi on DshClient { Future<List<AuditEvent>> listAuditEvents({DateTime? from, DateTime? to, String? category, String? outcome, String? query}); Future<String> exportAuditEvents({DateTime? from, DateTime? to, String? category, String? outcome, String? query}); }`
  - `auditEventsProvider` (`FutureProvider.autoDispose.family<List<AuditEvent>, AuditFilter>`), `AuditFilter` (`from,to,category,outcome,query`).
  - `AuditPage` with day-grouped list, filters, detail dialog, export button saving `audit-YYYYMMDD-HHMMSS.jsonl` to Downloads/share.

- [ ] **Step 1: Write failing tests**

- Client test: fake carrier returns two events; assert query encoding and parsing; 503 → `DshRemoteException('unavailable', 'audit unavailable')`.
- State test: filter by category/outcome/time and day grouping.
- Widget test: list renders events, filter changes provider input, detail opens, export action receives selected filter, empty/error states show correct copy.

- [ ] **Step 2: Run tests and verify failure**

Run: `(cd packages/dsh_client && dart test test/audit_api_test.dart)` and `(cd app && flutter test test/state/audit_state_test.dart test/settings/audit_page_test.dart)`
Expected: FAIL (missing files).

- [ ] **Step 3: Implement client/state/page**

- Add `SettingsPageId.audit`, `SettingsPageMeta` (group `_general`, keyword `searchKwAudit`, link `audit`), settings switch and tile; add a permission-page link to `AuditPage`.
- Add six-locale keys: `auditTitle`, `auditCategoryPermission`, `auditCategoryTool`, `auditCategoryPlugin`, `auditOutcomeAllowed`, `auditOutcomeDenied`, `auditOutcomeOk`, `auditOutcomeFailed`, `auditOutcomeCancelled`, `auditOutcomeChanged`, `auditNoRecords`, `auditLoadFailed`, `auditExport`, `auditExportDone`, `auditExportFailed`, `auditFilterCategory`, `auditFilterOutcome`, `auditFilterTime`, `auditDetail`, `auditSummary`; add `searchKwAudit`.
- Export uses existing `FilesChannel.saveToDownloads` when available; otherwise `SharePlus.instance.share` with the generated file. On export failure, keep page and show error.

- [ ] **Step 4: Run tests and l10n check**

Run: `(cd packages/dsh_client && dart test test/audit_api_test.dart)`, `(cd app && flutter test test/state/audit_state_test.dart test/settings/audit_page_test.dart)`, `python3 app/tool/l10n_merge.py --check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/dsh_client/lib/src/audit_api.dart packages/dsh_client/lib/dsh_client.dart packages/dsh_client/test/audit_api_test.dart app/lib/state/audit_state.dart app/lib/ui/settings/audit_page.dart app/lib/ui/settings/index/spots.dart app/lib/ui/settings/index/settings_pages.dart app/lib/ui/settings/settings_screen.dart app/lib/ui/features/permission_page.dart app/lib/l10n/parts/audit_*.arb app/lib/l10n/parts/search_*.arb app/test/state/audit_state_test.dart app/test/settings/audit_page_test.dart app/test/settings/index/index_sync_test.dart
git commit -m "feat: add audit log viewer and export"
```

---

### Task 7: Storage service expansion and structured deletion adapters

**Files:**
- Modify: `app/lib/state/storage_cleanup.dart`
- Create: `app/lib/state/storage_cleanup_adapters.dart`
- Modify: `app/test/state/storage_cleanup_test.dart` (keep compatibility assertions)
- Create: `app/test/state/storage_cleanup_manager_test.dart`

**Interfaces:**
- Consumes: existing `StorageCleanupService` roots (`cacheRoot`, `tempRoot`, `supportRoot`, `guestFs`) and `GuestFs` paths.
- Produces:
  - Extend `StorageCleanupKind` with `auditLogs`.
  - `class StorageCleanupFilter { DateTime? olderThan; DateTime? from; DateTime? to; bool matches(DateTime? mtime); }`
  - `class StorageItem { final String id; final String group; final String name; final String? path; final int bytes; final DateTime? modifiedAt; final bool cleanable; }`
  - `class StorageCleanupReport { final int totalBytes; final int cleanableBytes; final int otherBytes; final int? runtimeBytes; final List<StorageItem> items; int bytesOf(StorageCleanupKind kind); }`
  - `class StorageClearResult { final int freedBytes; final List<String> failedIds; }`
  - `abstract interface class StorageItemDeleter { Future<void> deleteSkill(String id); Future<void> deletePlugin(String id); Future<void> deleteBackup(String id); }`
  - `StorageCleanupService.scan({StorageCleanupFilter? filter}) -> Future<StorageCleanupReport>`
  - `StorageCleanupService.clearItems(Set<String> ids, {StorageCleanupFilter? filter}) -> Future<StorageClearResult>`

- [ ] **Step 1: Write failing service tests**

- Create temp cache/temp/support/guest dirs with files and set `lastModified` mtimes; `scan(olderThan: now - 7 days)` returns only old files and counts; `clearItems` removes only selected IDs and leaves newer files.
- Retained groups: attachment file, workspace file, backup file, skill/plugin item; assert `clearItems` calls `StorageItemDeleter` for skill/plugin/backup and raw deletes attachment/workspace.
- Assert a locked/missing path returns in `failedIds` and does not count as freed.

- [ ] **Step 2: Run tests and verify failure**

Run: `(cd app && flutter test test/state/storage_cleanup_manager_test.dart)`
Expected: FAIL (missing types/methods).

- [ ] **Step 3: Implement scan/clear model**

- Keep `clear(Set<StorageCleanupKind>)` as compatibility wrapper over `clearItems`, and keep `bytesOf(StorageCleanupKind)` for existing callers/tests.
- For file-backed groups, list files recursively with `FileStat.modified`; filter by `StorageCleanupFilter.matches`; delete selected file/dir; keep roots and empty category dirs.
- Add `auditLogs` path `$DSH_HOME/dsh-app/audit`.
- Add groups: `attachments` (`$DSH_HOME/attachments`), `workspace` (`/root/workspace`), `backups` (`support/session-backups`), `skills`/`plugins` (enumerated via injected provider callbacks or `GuestFs` known roots). `runtimeBytes` from manifest `uncompressedBytes` when available; otherwise null.
- `storage_cleanup_adapters.dart`: implement `StorageItemDeleter` using existing managers: `InstalledPluginsController.remove(PluginBundle)`, skill manager delete, `SessionBackupStore.delete(SessionBackup)`; if a manager is busy/unavailable, throw a stable `StorageDeleteException` that maps to a failed ID.

- [ ] **Step 4: Run tests and verify pass**

Run: `(cd app && flutter test test/state/storage_cleanup_manager_test.dart)`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/lib/state/storage_cleanup.dart app/lib/state/storage_cleanup_adapters.dart app/test/state/storage_cleanup_test.dart app/test/state/storage_cleanup_manager_test.dart
git commit -m "feat: extend storage manager with selectable items and time filters"
```

---

### Task 8: Storage page overview, selection, and batch/time cleanup

**Files:**
- Modify: `app/lib/ui/settings/storage_cleanup_page.dart`
- Modify: `app/lib/l10n/parts/storage_cleanup_{zh,en,ja,ko,ru,es}.arb`
- Create: `app/test/settings/storage_cleanup_page_test.dart`

**Interfaces:**
- Consumes: Task 7 `StorageCleanupReport`, `StorageCleanupFilter`, `StorageItem`, `clearItems`.
- Produces: page sections `storage-cleanup-overview`, `storage-cleanup-cleanable`, `storage-cleanup-other`, `storage-cleanup-time-filter`, `storage-cleanup-batch`, `storage-cleanup-item-*`; confirmation keys `storage-cleanup-confirmation`, `storage-cleanup-confirm`.

- [ ] **Step 1: Write failing widget test**

- Pump page with fake `StorageCleanupService` returning overview and items; assert total/cleanable/other/runtime values, checkboxes, time chips.
- Select one cache item and one attachment; tap batch; assert confirmation lists both and `clearItems` called only after confirm.
- Tap per-item clean; assert only that ID sent. Select “早于 30 天”; assert filter passed to `scan`/`clearItems`.
- Fake partial failure; assert “已释放 X，N 项未清理” and failed item remains.

- [ ] **Step 2: Run test and verify failure**

Run: `(cd app && flutter test test/settings/storage_cleanup_page_test.dart)`
Expected: FAIL (old page lacks selection/time/overview).

- [ ] **Step 3: Implement page**

- Top overview card: total, cleanable, other, runtime (or “未统计”).
- Cleanable section: existing category rows plus audit logs; each row checkbox, size, count, per-row clean button.
- Other section: expandable attachments/workspace/skills/plugins/backups; each item checkbox + size + modified time; delete via `clearItems`; confirmation explains impact for attachments/workspace/skills/plugins/backups.
- Time filter chips: all / older 7 / older 30 / older 90 / custom range; pass `StorageCleanupFilter` to `scan` and `clearItems`; no timer or automatic call.
- Batch bar shows selected count/bytes; disabled while clearing; refresh invalidates report after success.

- [ ] **Step 4: Run tests and l10n check**

Run: `(cd app && flutter test test/settings/storage_cleanup_page_test.dart)`, `python3 app/tool/l10n_merge.py --check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/lib/ui/settings/storage_cleanup_page.dart app/lib/l10n/parts/storage_cleanup_*.arb app/test/settings/storage_cleanup_page_test.dart
git commit -m "feat: expand storage cleanup with overview and selectable items"
```

---

### Task 9: Rootfs injection, patch set, and release metadata

**Files:**
- Modify: `scripts/inject-plugins.py`
- Modify: `.github/workflows/build-patched-apk.yml`
- Modify: `README.md`, `CHANGELOG.md`
- Create: `patches/0014-usage-cost-panel.patch`, `patches/0015-reply-version-tree.patch`, `patches/0016-audit-log.patch`, `patches/0017-storage-manager.patch`

**Interfaces:**
- Consumes: Task 1/5 new bridge files (`lib/usage-records.js`, `lib/audit.js`, modified `lib/index.js`, `lib/session-deletion.js`).
- Produces: rootfs bridge includes all new/modified bridge files; `runtimeVersion` suffix `-r26`; CI patch list includes 0014–0017.

- [ ] **Step 1: Update injection and verify**

- In `inject-plugins.py`, add `lib/index.js`, `lib/usage-records.js`, `lib/audit.js` to the bridge file list; set `PATCH_SUFFIX = "-r26"`.
- Run injection against a clean r25 runtime fixture; assert `manifest.runtimeVersion` and rootfs `etc/dsh-app/runtime.json` end with `-r26`; run `check_runtime_bundle.py arm64`; second run is no-op.

- [ ] **Step 2: Generate patches and update workflow**

- Generate `0014`–`0017` with `diff -ruN <r25-base> <feature-tree>` (rewriting `---`/`+++` to `a/`/`b/`), then verify each with `patch -p1 --fuzz=0 --dry-run` and zero `.rej`.
- Update workflow patch lists for root/noroot, `RELEASE_TAG` to `v2.2.0-r26`, APK names, release notes, and l10n key checks for new titles.
- Update README/CHANGELOG with the four features and manual-only storage rule.

- [ ] **Step 3: Run final verification**

Run:
```bash
python3 app/tool/l10n_merge.py --check
node --test runtime/tests/usage-records.test.mjs runtime/tests/audit.test.mjs runtime/tests/session-deletion-route.test.mjs runtime/tests/session-deletion-core.test.mjs
```
Expected: l10n passes; all Node tests pass; patch chain has zero `.rej`.

- [ ] **Step 4: Commit**

```bash
git add scripts/inject-plugins.py .github/workflows/build-patched-apk.yml README.md CHANGELOG.md patches/0014-usage-cost-panel.patch patches/0015-reply-version-tree.patch patches/0016-audit-log.patch patches/0017-storage-manager.patch
git commit -m "feat: package r26 management features"
```
