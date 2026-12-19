// SPDX-FileCopyrightText: 2026 DSH Remote contributors
// SPDX-License-Identifier: MIT
// Ported from ds-harness-remote 77604776 packages/protocol/src/close-semantics.ts.

/// Close reasons, not bare application codes, distinguish a Server restart
/// from heartbeat expiry. Unknown application codes are terminal.
class ControlCloseClassification {
  const ControlCloseClassification({
    required this.serverShutdown,
    required this.heartbeatTimeout,
    required this.rediscoverGateway,
    required this.retryable,
    required this.replaced,
  });

  final bool serverShutdown;
  final bool heartbeatTimeout;
  final bool rediscoverGateway;
  final bool retryable;
  final bool replaced;
}

ControlCloseClassification classifyControlClose(int? code, String? reason) {
  final normalized = reason?.trim() ?? '';
  final shutdown = const [4009, 4001, 1013].contains(code) && normalized == 'server shutdown';
  final heartbeat =
      (code == 4009 && normalized == 'heartbeat timeout') || (code == 4001 && normalized == 'CONNECTION_FAILED');
  return ControlCloseClassification(
    serverShutdown: shutdown,
    heartbeatTimeout: heartbeat,
    rediscoverGateway: code == 1013 && reason == 'rediscover gateway',
    // A bare WebSocket-level close carries no application verdict: protocol error,
    // dropped socket and the empty close that dart:io reports for a suspended
    // socket all have to re-enter the reconnect path. Codes in the application
    // range stay terminal unless they name a shutdown or a heartbeat.
    retryable: shutdown || heartbeat || code == null || (code >= 1000 && code < 4000),
    replaced: code == 4003,
  );
}
