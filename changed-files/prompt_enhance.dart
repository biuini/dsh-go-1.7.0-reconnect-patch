// 提示词增强：把输入框里的草稿改写成清晰、自包含、可直接执行的提示词。
//
// 模型调用走 DSH 本身：建一个临时会话，设成当前会话选中的
// provider / model / reasoningEffort，发增强指令，等它回复，然后把临时会话删掉。
// 当前对话不受影响 —— 增强结果只回填输入框，不发送。

import 'dart:async';

import 'package:dsh_client/dsh_client.dart';

/// 增强指令：保留原意、语言与所有具体事实；补全目标、约束、步骤与输出格式；
/// 缺失的关键信息用占位符标出；只输出提示词本身。
const promptEnhanceInstructions = '''
你是提示词增强助手。用户会给你一段「草稿」，请把它改写成一条清晰、自包含、可直接执行的提示词。

规则：
1. 保留原意与语言（原文是什么语言就用什么语言），不要翻译。
2. 原稿里的所有具体事实必须原样保留：名称、路径、数字、版本、标识符、要求。
3. 补全目标、约束、步骤与期望的输出格式；原稿隐含的可以写明，但不得凭空编造。
4. 原稿没有提供的关键信息用尖括号占位符标出，例如 <目标文件路径>、<端口>。
5. 只输出增强后的提示词文本：不要解释、不要前言、不要代码围栏、不要额外评论。
6. 这是纯文本改写任务，不要调用任何工具。

草稿：
''';

/// 把 [draft] 包进增强指令。
String buildPromptEnhanceMessage(String draft) => '$promptEnhanceInstructions\n$draft\n';

/// 增强失败的原因。
enum PromptEnhanceFailure { timeout, empty, unavailable }

/// [enhancePromptWithModel] 失败时抛出。
class PromptEnhanceException implements Exception {
  const PromptEnhanceException(this.failure);
  final PromptEnhanceFailure failure;
  @override
  String toString() => 'PromptEnhanceException(${failure.name})';
}

/// 用 [selection] 的模型（provider / model / reasoningEffort）增强 [draft]，
/// 返回增强后的提示词文本。
///
/// 通过临时会话调用 DSH 宿主上的模型：建会话 → 设成当前模型 → 发指令 →
/// 等回复 → 删会话。当前对话不受影响。
Future<String> enhancePromptWithModel(
  DshClient client, {
  required String draft,
  required ModelSelection selection,
  Duration timeout = const Duration(seconds: 90),
}) async {
  final created = await client.createSession();
  final tempId = created.sessionId;
  if (tempId.isEmpty) throw const PromptEnhanceException(PromptEnhanceFailure.unavailable);
  try {
    await client.setModelResult(
      tempId,
      provider: selection.provider,
      model: selection.model,
      reasoningEffort: selection.reasoningEffort,
    );
    await client.prompt(tempId, buildPromptEnhanceMessage(draft));
    Object? waited;
    try {
      waited = await client
          .rpc
          .call(
            'session/wait',
            {
              'request': {'sessionId': tempId, 'timeoutMs': timeout.inMilliseconds, 'maxMessages': 12},
            },
            timeout + const Duration(seconds: 10),
          )
          .timeout(timeout + const Duration(seconds: 20));
    } on TimeoutException {
      throw const PromptEnhanceException(PromptEnhanceFailure.timeout);
    }
    if (promptEnhanceTimedOut(waited)) {
      throw const PromptEnhanceException(PromptEnhanceFailure.timeout);
    }
    final text = promptEnhanceResultText(waited);
    if (text == null) throw const PromptEnhanceException(PromptEnhanceFailure.empty);
    return text;
  } finally {
    unawaited(discardTempSession(client, tempId));
  }
}

/// `session/wait` 的结果是不是超时（reason 为 `timeout`）。
bool promptEnhanceTimedOut(Object? waited) => _map(waited)['reason'] == 'timeout';

/// 从 `session/wait` 的 `output.records` 里取最新一条带文本的助手消息。
///
/// records 是新到旧排列（服务端从高 seq 往低走）；跳过只有工具调用的消息。
String? promptEnhanceResultText(Object? waited) {
  final value = _map(waited);
  if (value['reason'] != 'idle') return null;
  final output = _map(value['output']);
  for (final record in _list(output['records'])) {
    final event = SessionLogEvent.fromJson(_map(record)['event']);
    if (event is! AssistantMessageEvent) continue;
    final text = stripPromptEnhanceFence(event.message.text);
    if (text.isNotEmpty) return text;
  }
  return null;
}

/// 去掉模型包住整段回复的代码围栏（``` 或 ```markdown）。
String stripPromptEnhanceFence(String raw) {
  var text = raw.trim();
  if (text.length > 6 && text.startsWith('```') && text.endsWith('```')) {
    final newline = text.indexOf('\n');
    if (newline > 0) text = text.substring(newline + 1, text.length - 3).trim();
  }
  return text;
}

/// 用完丢掉临时会话：先停掉可能还在跑的回合，再删；删不了就归档。
Future<void> discardTempSession(DshClient client, String sessionId) async {
  try {
    await client.cancel(sessionId);
  } on Object catch (_) {
    // 已经结束或已消失：继续走删除。
  }
  for (var attempt = 0; attempt < 4; attempt++) {
    try {
      await client.deleteSessionPermanently(sessionId);
      return;
    } on Object catch (_) {
      await Future<void>.delayed(const Duration(milliseconds: 400));
    }
  }
  try {
    await client.archiveSession(sessionId, stopActivity: true);
  } on Object catch (_) {
    // 清理失败不影响增强结果。
  }
}

Map<String, Object?> _map(Object? value) =>
    value is Map ? value.cast<String, Object?>() : const <String, Object?>{};

List<Object?> _list(Object? value) => value is List ? value : const <Object?>[];
