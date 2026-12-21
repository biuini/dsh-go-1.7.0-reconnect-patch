import 'dart:convert';

import 'package:dsh_client/conversation_intelligence.dart';
import 'package:test/test.dart';

void main() {
  test('context profile creates a deduplicated snapshot', () {
    final profile = ContextProfile(
      conversationId: 'current',
      pinnedMessageIds: const ['m1'],
      excludedMessageIds: const ['m2'],
      sources: const [
        SourceRef(conversationId: 'old', messageId: 'x', title: 'Old'),
        SourceRef(conversationId: 'old', messageId: 'x', title: 'Old duplicate'),
      ],
    );

    final snapshot = profile.snapshot([
      const SourceRef(conversationId: 'current', messageId: 'm1', title: 'Pinned'),
      const SourceRef(conversationId: 'current', messageId: 'm2', title: 'Excluded'),
      const SourceRef(conversationId: 'old', messageId: 'x', title: 'Old'),
    ]);

    expect(snapshot.sources.map((s) => s.key), ['current:m1', 'old:x']);
    expect(snapshot.sources, isNot(contains(predicate<SourceRef>((s) => s.messageId == 'm2'))));
  });

  test('pinned messages lead the snapshot even when candidates are unordered', () {
    final profile = ContextProfile(
      conversationId: 'current',
      pinnedMessageIds: const ['m2'],
    );

    final snapshot = profile.snapshot(const [
      SourceRef(conversationId: 'current', messageId: 'm1', title: 'Recent'),
      SourceRef(conversationId: 'current', messageId: 'm2', title: 'Pinned'),
    ]);

    expect(snapshot.sources.map((source) => source.messageId), ['m2', 'm1']);
  });

  test('context profile round trips cross-session sources and controls', () {
    final profile = ContextProfile(
      conversationId: 'current',
      pinnedMessageIds: const ['m1'],
      excludedMessageIds: const ['m2'],
      sources: const [
        SourceRef(conversationId: 'older', messageId: 'old-1', title: 'Earlier'),
      ],
    );

    final restored = ContextProfile.fromJson(
      jsonDecode(jsonEncode(profile.toJson())) as Map<String, Object?>,
    );

    expect(restored.conversationId, 'current');
    expect(restored.pinnedMessageIds, ['m1']);
    expect(restored.excludedMessageIds, ['m2']);
    expect(restored.sources.single.conversationId, 'older');
  });

  test('comparison run preserves one shared context for every model', () {
    final run = ModelComparisonRun.create(
      conversationId: 'c1',
      prompt: 'compare',
      context: const ContextSnapshot(
        id: 'ctx1',
        sources: [SourceRef(conversationId: 'c1', messageId: 'm1', title: 'One')],
      ),
      modelIds: const ['a', 'b'],
    );

    expect(run.requests.map((r) => r.contextSnapshotId), ['ctx1', 'ctx1']);
    expect(run.requests.map((r) => r.modelId), ['a', 'b']);
  });

  test('memory proposal must be confirmed before it becomes active', () {
    final proposed = MemoryItem.propose(
      id: 'mem1',
      scope: MemoryScope.project,
      category: MemoryCategory.fact,
      content: 'Use Dart 3.11',
      source: const SourceRef(conversationId: 'c1', messageId: 'm1', title: 'Source'),
    );

    expect(proposed.status, MemoryStatus.proposed);
    expect(proposed.confirm(), predicate<MemoryItem>((m) => m.status == MemoryStatus.active));
  });

  test('action items preserve source and remain proposed until confirmed', () {
    final action = ActionItem.propose(
      id: 'a1',
      title: 'Run tests',
      source: const SourceRef(conversationId: 'c1', messageId: 'm2', title: 'Plan'),
    );

    expect(action.status, ActionStatus.proposed);
    expect(action.confirm().status, ActionStatus.confirmed);
    expect(action.source.messageId, 'm2');
  });

  test('comparison run round trips its shared context and models', () {
    final run = ModelComparisonRun.create(
      conversationId: 'c1',
      prompt: 'compare',
      context: const ContextSnapshot(
        id: 'ctx1',
        sources: [SourceRef(conversationId: 'c1', messageId: 'm1', title: 'One')],
      ),
      modelIds: const ['a', 'b'],
    );

    final restored = ModelComparisonRun.fromJson(jsonDecode(jsonEncode(run.toJson())) as Map<String, Object?>);

    expect(restored.conversationId, 'c1');
    expect(restored.prompt, 'compare');
    expect(restored.modelIds, ['a', 'b']);
    expect(restored.context.id, 'ctx1');
    expect(restored.context.sources.single.messageId, 'm1');
    expect(
      restored.requests.map((request) => request.contextSnapshotId),
      ['ctx1', 'ctx1'],
    );
  });

  test('memory and action items round trip status and source', () {
    final source = const SourceRef(conversationId: 'c1', messageId: 'm2', title: 'Plan');
    final memory = MemoryItem.propose(
      id: 'mem1',
      scope: MemoryScope.project,
      category: MemoryCategory.fact,
      content: 'Use Dart 3.11',
      source: source,
      expiresAt: DateTime.utc(2027, 1, 1),
    ).confirm();
    final action = ActionItem.propose(id: 'a1', title: 'Run tests', source: source).confirm();

    final restoredMemory = MemoryItem.fromJson(jsonDecode(jsonEncode(memory.toJson())) as Map<String, Object?>);
    final restoredAction = ActionItem.fromJson(jsonDecode(jsonEncode(action.toJson())) as Map<String, Object?>);

    expect(restoredMemory.scope, MemoryScope.project);
    expect(restoredMemory.status, MemoryStatus.active);
    expect(restoredMemory.expiresAt, DateTime.utc(2027, 1, 1));
    expect(restoredMemory.source?.messageId, 'm2');
    expect(restoredAction.status, ActionStatus.confirmed);
    expect(restoredAction.source.messageId, 'm2');
  });
}
