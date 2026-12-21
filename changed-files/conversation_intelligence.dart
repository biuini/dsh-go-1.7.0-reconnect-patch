/// Shared, serializable state for AI conversation controls.
///
/// The app can use these value objects without coupling UI state to a Host
/// implementation. Host-backed search and model execution can serialize the
/// same source references and snapshots over an existing RPC envelope.
library;

import 'dart:convert';

enum MemoryScope { global, workspace, project, conversation }

enum MemoryCategory { preference, fact, convention, temporary }

enum MemoryStatus { proposed, active, archived }

enum ActionStatus { proposed, confirmed, inProgress, completed, cancelled }

class SourceRef {
  final String conversationId;
  final String? messageId;
  final String? fileId;
  final String title;
  final String? excerpt;
  final DateTime? createdAt;

  const SourceRef({
    required this.conversationId,
    required this.title,
    this.messageId,
    this.fileId,
    this.excerpt,
    this.createdAt,
  });

  String get key => '$conversationId:${messageId ?? fileId ?? title}';

  Map<String, Object?> toJson() => {
        'conversationId': conversationId,
        'messageId': messageId,
        'fileId': fileId,
        'title': title,
        'excerpt': excerpt,
        'createdAt': createdAt?.toUtc().toIso8601String(),
      };

  factory SourceRef.fromJson(Map<String, Object?> json) => SourceRef(
        conversationId: json['conversationId']! as String,
        title: json['title']! as String,
        messageId: json['messageId'] as String?,
        fileId: json['fileId'] as String?,
        excerpt: json['excerpt'] as String?,
        createdAt: _date(json['createdAt']),
      );
}

class ContextProfile {
  final String conversationId;
  final List<String> pinnedMessageIds;
  final List<String> excludedMessageIds;
  final List<SourceRef> sources;
  final bool memoryEnabled;
  final int version;

  const ContextProfile({
    required this.conversationId,
    this.pinnedMessageIds = const [],
    this.excludedMessageIds = const [],
    this.sources = const [],
    this.memoryEnabled = true,
    this.version = 1,
  });

  ContextSnapshot snapshot(Iterable<SourceRef> candidates) {
    final excluded = excludedMessageIds.toSet();
    final pinned = pinnedMessageIds.toSet();
    final seen = <String>{};
    final selected = <SourceRef>[];
    final all = [...sources, ...candidates];
    final ordered = [
      ...all.where((source) =>
          source.conversationId == conversationId &&
          source.messageId != null &&
          pinned.contains(source.messageId)),
      ...all.where((source) =>
          source.conversationId != conversationId ||
          source.messageId == null ||
          !pinned.contains(source.messageId)),
    ];
    for (final source in ordered) {
      if (source.conversationId == conversationId &&
          source.messageId != null &&
          excluded.contains(source.messageId)) {
        continue;
      }
      if (seen.add(source.key)) selected.add(source);
    }
    return ContextSnapshot(id: 'ctx-${DateTime.now().microsecondsSinceEpoch}', sources: selected);
  }

  Map<String, Object?> toJson() => {
        'conversationId': conversationId,
        'pinnedMessageIds': pinnedMessageIds,
        'excludedMessageIds': excludedMessageIds,
        'sources': sources.map((source) => source.toJson()).toList(),
        'memoryEnabled': memoryEnabled,
        'version': version,
      };

  factory ContextProfile.fromJson(Map<String, Object?> json) => ContextProfile(
        conversationId: json['conversationId']! as String,
        pinnedMessageIds: _strings(json['pinnedMessageIds']),
        excludedMessageIds: _strings(json['excludedMessageIds']),
        sources: _objects(json['sources']).map(SourceRef.fromJson).toList(),
        memoryEnabled: json['memoryEnabled'] as bool? ?? true,
        version: json['version'] as int? ?? 1,
      );
}

class ContextSnapshot {
  final String id;
  final List<SourceRef> sources;
  final int? estimatedTokens;
  final bool truncated;

  const ContextSnapshot({
    required this.id,
    required this.sources,
    this.estimatedTokens,
    this.truncated = false,
  });

  factory ContextSnapshot.fromJson(Map<String, Object?> json) => ContextSnapshot(
        id: json['id']! as String,
        sources: _objects(json['sources']).map(SourceRef.fromJson).toList(),
        estimatedTokens: json['estimatedTokens'] as int?,
        truncated: json['truncated'] as bool? ?? false,
      );

  Map<String, Object?> toJson() => {
        'id': id,
        'sources': sources.map((source) => source.toJson()).toList(),
        'estimatedTokens': estimatedTokens,
        'truncated': truncated,
      };
}

class ModelComparisonRequest {
  final String modelId;
  final String contextSnapshotId;

  const ModelComparisonRequest({required this.modelId, required this.contextSnapshotId});

  Map<String, Object?> toJson() => {'modelId': modelId, 'contextSnapshotId': contextSnapshotId};

  factory ModelComparisonRequest.fromJson(Map<String, Object?> json) => ModelComparisonRequest(
        modelId: json['modelId']! as String,
        contextSnapshotId: json['contextSnapshotId']! as String,
      );
}

class ModelComparisonRun {
  final String id;
  final String conversationId;
  final String prompt;
  final ContextSnapshot context;
  final List<String> modelIds;

  const ModelComparisonRun({
    required this.id,
    required this.conversationId,
    required this.prompt,
    required this.context,
    required this.modelIds,
  });

  factory ModelComparisonRun.create({
    required String conversationId,
    required String prompt,
    required ContextSnapshot context,
    required List<String> modelIds,
  }) => ModelComparisonRun(
        id: 'cmp-${DateTime.now().microsecondsSinceEpoch}',
        conversationId: conversationId,
        prompt: prompt,
        context: context,
        modelIds: List.unmodifiable(modelIds),
      );

  factory ModelComparisonRun.fromJson(Map<String, Object?> json) => ModelComparisonRun(
        id: json['id']! as String,
        conversationId: json['conversationId']! as String,
        prompt: json['prompt']! as String,
        context: ContextSnapshot.fromJson(_map(json['context'])),
        modelIds: List.unmodifiable(_strings(json['modelIds'])),
      );

  Map<String, Object?> toJson() => {
        'id': id,
        'conversationId': conversationId,
        'prompt': prompt,
        'context': context.toJson(),
        'modelIds': modelIds,
      };

  List<ModelComparisonRequest> get requests => [
        for (final modelId in modelIds)
          ModelComparisonRequest(modelId: modelId, contextSnapshotId: context.id),
      ];
}

class MemoryItem {
  final String id;
  final MemoryScope scope;
  final MemoryCategory category;
  final String content;
  final SourceRef? source;
  final MemoryStatus status;
  final DateTime? expiresAt;

  const MemoryItem({
    required this.id,
    required this.scope,
    required this.category,
    required this.content,
    required this.status,
    this.source,
    this.expiresAt,
  });

  factory MemoryItem.propose({
    required String id,
    required MemoryScope scope,
    required MemoryCategory category,
    required String content,
    SourceRef? source,
    DateTime? expiresAt,
  }) => MemoryItem(
        id: id,
        scope: scope,
        category: category,
        content: content,
        source: source,
        status: MemoryStatus.proposed,
        expiresAt: expiresAt,
      );

  factory MemoryItem.fromJson(Map<String, Object?> json) => MemoryItem(
        id: json['id']! as String,
        scope: _enumValue(MemoryScope.values, json['scope'], MemoryScope.conversation),
        category: _enumValue(MemoryCategory.values, json['category'], MemoryCategory.fact),
        content: json['content']! as String,
        source: json['source'] == null ? null : SourceRef.fromJson(_map(json['source'])),
        status: _enumValue(MemoryStatus.values, json['status'], MemoryStatus.proposed),
        expiresAt: _date(json['expiresAt']),
      );

  Map<String, Object?> toJson() => {
        'id': id,
        'scope': scope.name,
        'category': category.name,
        'content': content,
        'source': source?.toJson(),
        'status': status.name,
        'expiresAt': expiresAt?.toUtc().toIso8601String(),
      };

  MemoryItem confirm() => MemoryItem(
        id: id,
        scope: scope,
        category: category,
        content: content,
        source: source,
        status: MemoryStatus.active,
        expiresAt: expiresAt,
      );
}

class ActionItem {
  final String id;
  final String title;
  final String? description;
  final String? owner;
  final DateTime? dueAt;
  final SourceRef source;
  final ActionStatus status;

  const ActionItem({
    required this.id,
    required this.title,
    required this.source,
    required this.status,
    this.description,
    this.owner,
    this.dueAt,
  });

  factory ActionItem.propose({
    required String id,
    required String title,
    required SourceRef source,
    String? description,
    String? owner,
    DateTime? dueAt,
  }) => ActionItem(
        id: id,
        title: title,
        source: source,
        status: ActionStatus.proposed,
        description: description,
        owner: owner,
        dueAt: dueAt,
      );

  factory ActionItem.fromJson(Map<String, Object?> json) => ActionItem(
        id: json['id']! as String,
        title: json['title']! as String,
        description: json['description'] as String?,
        owner: json['owner'] as String?,
        dueAt: _date(json['dueAt']),
        source: SourceRef.fromJson(_map(json['source'])),
        status: _enumValue(ActionStatus.values, json['status'], ActionStatus.proposed),
      );

  Map<String, Object?> toJson() => {
        'id': id,
        'title': title,
        'description': description,
        'owner': owner,
        'dueAt': dueAt?.toUtc().toIso8601String(),
        'source': source.toJson(),
        'status': status.name,
      };

  ActionItem confirm() => ActionItem(
        id: id,
        title: title,
        source: source,
        status: ActionStatus.confirmed,
        description: description,
        owner: owner,
        dueAt: dueAt,
      );
}

DateTime? _date(Object? value) => value is String ? DateTime.tryParse(value) : null;

Map<String, Object?> _map(Object? value) => value is Map
    ? value.map((key, value) => MapEntry(key.toString(), value))
    : const {};

T _enumValue<T extends Enum>(List<T> values, Object? value, T fallback) =>
    values.where((item) => item.name == value).firstOrNull ?? fallback;

List<String> _strings(Object? value) => value is List ? value.whereType<String>().toList() : const [];

List<Map<String, Object?>> _objects(Object? value) => value is List
    ? value.whereType<Map>().map((item) => item.map((key, value) => MapEntry(key.toString(), value))).toList()
    : const [];

String encodeSource(SourceRef source) => jsonEncode(source.toJson());
