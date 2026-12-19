// 输入框旁那颗「增强提示词」按钮：把草稿改写成清晰、自包含、可直接执行的提示词。

import 'package:flutter/material.dart';

import '../../../l10n/l10n.dart';
import '../../theme/app_icons.dart';

/// 输入框旁 40×40 的「增强提示词」按钮。
///
/// 草稿为空时禁用；请求期间显示进度并挡住重复点击。
class PromptEnhanceButton extends StatelessWidget {
  const PromptEnhanceButton({
    super.key,
    required this.controller,
    required this.busy,
    required this.onPressed,
  });

  final TextEditingController controller;
  final bool busy;
  final VoidCallback? onPressed;

  static const size = 40.0;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final scheme = Theme.of(context).colorScheme;
    return ValueListenableBuilder<TextEditingValue>(
      valueListenable: controller,
      builder: (context, value, _) {
        final enabled = !busy && onPressed != null && value.text.trim().isNotEmpty;
        return Semantics(
          button: true,
          enabled: enabled,
          label: l10n.chatEnhancePrompt,
          child: Tooltip(
            message: l10n.chatEnhancePrompt,
            child: InkResponse(
              onTap: enabled ? onPressed : null,
              radius: size / 2,
              child: SizedBox.square(
                dimension: size,
                child: Center(
                  child: busy
                      ? const SizedBox.square(
                          dimension: 18,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : Icon(
                          AppIcons.enhancePrompt,
                          size: 20,
                          color: scheme.onSurface.withValues(alpha: enabled ? 0.72 : 0.28),
                        ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}
