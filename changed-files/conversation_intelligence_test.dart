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
}
