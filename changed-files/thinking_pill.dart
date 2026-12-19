// SPDX-FileCopyrightText: 2026 CikeSeven
// SPDX-License-Identifier: MIT
//
// 思考模式胶囊:输入框上方那排胶囊里的一颗。
//
// 当前模型有 ≥2 档思考深度时出现,显示「思考深度 · 高」;点一下打开小弹层,
// 用和模型选择器里同一个分段胶囊换档,不必再进模型面板。

import 'package:dsh_client/dsh_client.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../l10n/l10n.dart';
import '../../../state/models_state.dart';
import '../../common/app_sheet.dart';
import '../../common/segmented_pill.dart';
import '../../common/sheet_title_bar.dart';
import '../../theme/app_icons.dart';
import '../../theme/theme.dart';
import '../model_sheet.dart' show effortLabel;

/// 这个模型有没有可选的思考档位:至少两档才值得给个选择按钮。
bool hasThinkingModes(ModelCatalog? catalog, ModelSelection? selection) {
  final info = findModel(catalog, selection ?? catalog?.defaultSelection);
  return (info?.efforts.length ?? 0) > 1;
}

/// 当前生效的思考档位 id:遵循模型选择,再退回默认档与第一档。
String thinkingEffortOf(ModelInfo model, ModelSelection? selection) {
  return selection?.reasoningEffort ?? model.defaultEffort ?? model.efforts.first.id;
}

/// 「思考深度 · 高」:输入框上方那颗思考模式胶囊,和权限胶囊同高(34)。
class ThinkingModePill extends ConsumerWidget {
  const ThinkingModePill({super.key, required this.selection, required this.onSelected});

  final ModelSelection? selection;
  final ValueChanged<ModelSelection> onSelected;

  static const height = 34.0;
  static const inset = 12.0;
  static const icon = 16.0;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final theme = Theme.of(context);
    final fg = theme.colorScheme.onSurface;
    final catalog = ref.watch(currentModelCatalogProvider);
    final effective = selection ?? catalog?.defaultSelection;
    final info = findModel(catalog, effective);
    final efforts = info?.efforts ?? const <ReasoningEffort>[];
    if (info == null || effective == null || efforts.length < 2) return const SizedBox.shrink();
    final effort = thinkingEffortOf(info, effective);
    final name = efforts.firstWhere((e) => e.id == effort, orElse: () => efforts.first).name;
    final label = effortLabel(effort, name);
    final text = '${l10n.viewModelEffort} · $label';
    final style = theme.textTheme.labelMedium?.copyWith(color: fg);
    void open() => showThinkingSheet(context, selection: effective, info: info, onSelected: onSelected);
    return Semantics(
      button: true,
      label: l10n.viewModelEffortLabel(label),
      excludeSemantics: true,
      child: GlassSurface(
        tier: GlassTier.chrome,
        borderRadius: BorderRadius.circular(height / 2),
        child: Material(
          type: MaterialType.transparency,
          clipBehavior: Clip.antiAlias,
          shape: const StadiumBorder(),
          child: InkWell(
            onTap: open,
            child: SizedBox(
              height: height,
              child: Padding(
                padding: const EdgeInsets.only(left: inset, right: inset - 4),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(AppIcons.tip, size: icon, color: fg),
                    const SizedBox(width: 6),
                    Flexible(
                      child: Text(text, maxLines: 1, overflow: TextOverflow.ellipsis, softWrap: false, style: style),
                    ),
                    const SizedBox(width: 4),
                    Icon(AppIcons.expand, size: 14, color: fg.withValues(alpha: 0.6)),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// 思考模式的小弹层:一条分段胶囊,点一档立即生效并收起。
Future<void> showThinkingSheet(
  BuildContext context, {
  required ModelSelection selection,
  required ModelInfo info,
  required ValueChanged<ModelSelection> onSelected,
}) {
  return showAppSheet<void>(
    context,
    isScrollControlled: true,
    builder: (context) => _ThinkingSheet(selection: selection, info: info, onSelected: onSelected),
  );
}

class _ThinkingSheet extends StatelessWidget {
  const _ThinkingSheet({required this.selection, required this.info, required this.onSelected});

  final ModelSelection selection;
  final ModelInfo info;
  final ValueChanged<ModelSelection> onSelected;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final current = thinkingEffortOf(info, selection);
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.only(bottom: 20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            SheetTitleBar(l10n.viewModelEffort),
            Padding(
              padding: const EdgeInsets.fromLTRB(SheetTitleBar.inset, 12, SheetTitleBar.inset, 0),
              child: SegmentedPill<String>(
                height: 40,
                segments: [for (final e in info.efforts) PillSegment(e.id, effortLabel(e.id, e.name))],
                selected: current,
                onChanged: (id) {
                  onSelected(ModelSelection(provider: selection.provider, model: selection.model, reasoningEffort: id));
                  Navigator.of(context).maybePop();
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}
