import 'dart:async';

import 'package:flutter/foundation.dart' show immutable;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../agents/llm/llm_channel.dart';
import '../../../agents/run_events.dart';
import '../../../app/providers/agent_providers.dart';
import '../../../app/providers/core_providers.dart';
import '../../../app/providers/sidecar_providers.dart';
import '../../../core/errors.dart';
import '../../../genui/bridge/run_surface_projector.dart';

@immutable
final class InvestigationTurn {
  const InvestigationTurn({
    required this.runId,
    required this.question,
    required this.surfaceId,
    required this.startedAt,
    this.completedAt,
    this.running = true,
    this.interrupted = false,
    this.activeStage = 0,
    this.activeRole,
    this.completedStages = const {},
    this.events = const [],
    this.roleThoughts = const {},
    this.summary,
    this.failure,
  });

  final String runId;
  final String question;
  final String surfaceId;
  final DateTime startedAt;
  final DateTime? completedAt;
  final bool running;
  final bool interrupted;
  final int activeStage;
  final String? activeRole;
  final Set<int> completedStages;
  final List<RunEvent> events;
  final Map<String, String> roleThoughts;
  final RunSummary? summary;
  final String? failure;

  InvestigationTurn copyWith({
    DateTime? completedAt,
    bool? running,
    bool? interrupted,
    int? activeStage,
    String? activeRole,
    Set<int>? completedStages,
    List<RunEvent>? events,
    Map<String, String>? roleThoughts,
    RunSummary? summary,
    String? failure,
  }) => InvestigationTurn(
    runId: runId,
    question: question,
    surfaceId: surfaceId,
    startedAt: startedAt,
    completedAt: completedAt ?? this.completedAt,
    running: running ?? this.running,
    interrupted: interrupted ?? this.interrupted,
    activeStage: activeStage ?? this.activeStage,
    activeRole: activeRole ?? this.activeRole,
    completedStages: completedStages ?? this.completedStages,
    events: events ?? this.events,
    roleThoughts: roleThoughts ?? this.roleThoughts,
    summary: summary ?? this.summary,
    failure: failure ?? this.failure,
  );
}

@immutable
final class InvestigationSession {
  const InvestigationSession({
    required this.id,
    required this.title,
    required this.createdAt,
    this.turns = const [],
  });

  final String id;
  final String title;
  final DateTime createdAt;
  final List<InvestigationTurn> turns;

  InvestigationSession copyWith({
    String? title,
    List<InvestigationTurn>? turns,
  }) => InvestigationSession(
    id: id,
    title: title ?? this.title,
    createdAt: createdAt,
    turns: turns ?? this.turns,
  );
}

@immutable
final class InvestigationState {
  const InvestigationState({
    this.sessions = const [],
    this.activeSessionId,
    this.errorBanner,
  });

  final List<InvestigationSession> sessions;
  final String? activeSessionId;
  final String? errorBanner;

  InvestigationSession? get activeSession {
    if (sessions.isEmpty) return null;
    if (activeSessionId == null) return sessions.first;
    for (final s in sessions) {
      if (s.id == activeSessionId) return s;
    }
    return sessions.first;
  }

  List<InvestigationTurn> get turns => activeSession?.turns ?? const [];
  bool get isRunning => turns.any((t) => t.running);
  InvestigationTurn? get latestTurn => turns.isEmpty ? null : turns.last;

  InvestigationState copyWith({
    List<InvestigationSession>? sessions,
    String? activeSessionId,
    String? errorBanner,
  }) => InvestigationState(
    sessions: sessions ?? this.sessions,
    activeSessionId: activeSessionId ?? this.activeSessionId,
    errorBanner: errorBanner,
  );
}

final investigationViewModelProvider =
    NotifierProvider<InvestigationViewModel, InvestigationState>(
      InvestigationViewModel.new,
    );

final class InvestigationViewModel extends Notifier<InvestigationState> {
  StreamSubscription<RunEvent>? _sub;
  StreamSubscription<LlmStreamChunk>? _thoughtSub;

  @override
  InvestigationState build() {
    ref.onDispose(() {
      _sub?.cancel();
      _thoughtSub?.cancel();
    });
    final initial = InvestigationSession(
      id: 'session_${DateTime.now().microsecondsSinceEpoch}',
      title: '新研判对话',
      createdAt: DateTime.now(),
    );
    return InvestigationState(
      sessions: [initial],
      activeSessionId: initial.id,
    );
  }

  void newSession() {
    if (state.isRunning) return;
    final session = InvestigationSession(
      id: 'session_${DateTime.now().microsecondsSinceEpoch}',
      title: '新研判对话',
      createdAt: DateTime.now(),
    );
    state = InvestigationState(
      sessions: [session, ...state.sessions],
      activeSessionId: session.id,
    );
  }

  void selectSession(String id) {
    if (state.isRunning) return;
    state = state.copyWith(activeSessionId: id, errorBanner: null);
  }

  void deleteSession(String id) {
    if (state.isRunning) return;
    final remaining = state.sessions.where((s) => s.id != id).toList();
    if (remaining.isEmpty) {
      final fresh = InvestigationSession(
        id: 'session_${DateTime.now().microsecondsSinceEpoch}',
        title: '新研判对话',
        createdAt: DateTime.now(),
      );
      state = InvestigationState(
        sessions: [fresh],
        activeSessionId: fresh.id,
      );
      return;
    }
    final nextActive = state.activeSessionId == id
        ? remaining.first.id
        : state.activeSessionId;
    state = InvestigationState(
      sessions: remaining,
      activeSessionId: nextActive,
    );
  }

  void _updateTurn(
    String sessionId,
    String runId,
    InvestigationTurn Function(InvestigationTurn current) updater,
  ) {
    final sIdx = state.sessions.indexWhere((s) => s.id == sessionId);
    if (sIdx < 0) return;
    final session = state.sessions[sIdx];
    final tIdx = session.turns.indexWhere((t) => t.runId == runId);
    if (tIdx < 0) return;
    final nextTurns = [...session.turns]..[tIdx] = updater(session.turns[tIdx]);
    final nextSessions = [...state.sessions]
      ..[sIdx] = session.copyWith(turns: nextTurns);
    state = state.copyWith(sessions: nextSessions);
  }

  Future<void> submit(String rawQuestion) async {
    final question = rawQuestion.trim();
    if (question.isEmpty || state.isRunning) {
      return;
    }
    final hasKey = ref.read(hasApiKeyProvider).asData?.value ?? false;
    if (!hasKey) {
      state = state.copyWith(
        errorBanner: '尚未配置主模型密钥。请前往「系统 → AI 模型与引擎」配置后发起研判。',
      );
      return;
    }

    final active = state.activeSession ??
        InvestigationSession(
          id: 'session_${DateTime.now().microsecondsSinceEpoch}',
          title: '新研判对话',
          createdAt: DateTime.now(),
        );
    final sessionId = active.id;
    final runId = 'run_${DateTime.now().microsecondsSinceEpoch}';
    final surfaceId = 'surface_$runId';
    final turn = InvestigationTurn(
      runId: runId,
      question: question,
      surfaceId: surfaceId,
      startedAt: DateTime.now(),
    );
    final nextTitle = active.turns.isEmpty
        ? (question.length > 18 ? '${question.substring(0, 18)}…' : question)
        : active.title;
    final updatedSession = active.copyWith(
      title: nextTitle,
      turns: [...active.turns, turn],
    );
    final sIdx = state.sessions.indexWhere((s) => s.id == sessionId);
    final nextSessions = sIdx >= 0
        ? ([...state.sessions]..[sIdx] = updatedSession)
        : [updatedSession, ...state.sessions];
    state = InvestigationState(
      sessions: nextSessions,
      activeSessionId: sessionId,
    );

    final controller = ref.read(investigationControllerProvider);
    final bridge = ref.read(surfaceBridgeProvider);
    final thoughtStream = ref.read(llmThoughtStreamControllerProvider).stream;

    await _thoughtSub?.cancel();
    _thoughtSub = thoughtStream.listen((chunk) {
      if (!chunk.isReasoning && chunk.delta.trim().isEmpty) return;
      _updateTurn(sessionId, runId, (current) {
        if (!current.running) return current;
        final nextThoughts = Map<String, String>.from(current.roleThoughts);
        final prev = nextThoughts[chunk.role] ?? '';
        if (prev.length < 4000) {
          nextThoughts[chunk.role] = prev + chunk.delta;
        }
        return current.copyWith(
          activeRole: chunk.role,
          roleThoughts: nextThoughts,
        );
      });
    });

    await _sub?.cancel();
    _sub = controller
        .run(question, runId: runId)
        .listen(
          (event) {
            _updateTurn(sessionId, runId, (current) {
              final nextEvents = [...current.events, event];
              var nextStage = current.activeStage;
              final nextDone = {...current.completedStages};
              var running = current.running;
              RunSummary? summary = current.summary;
              String? failure = current.failure;

              switch (event) {
                case RunStarted():
                  nextStage = 0;
                case AgentActivity(:final action):
                  if (action == 'evidence_shared') {
                    nextDone.add(0);
                    nextStage = 1;
                  } else if (action == 'peer_review') {
                    nextDone.addAll([0, 1]);
                    nextStage = 2;
                  } else if (action == 'arbitrate') {
                    nextDone.addAll([0, 1, 2, 3]);
                    nextStage = 4;
                  }
                case ConflictFound():
                  nextDone.addAll([0, 1, 2]);
                  nextStage = 3;
                case ToolInvoked():
                  break;
                case ClaimProduced():
                  break;
                case RunFailed(:final message):
                  running = false;
                  failure = message;
                  _thoughtSub?.cancel();
                case RunFinished(summary: final s):
                  running = false;
                  summary = s;
                  nextDone.addAll([0, 1, 2, 3, 4, 5]);
                  nextStage = 5;
                  _thoughtSub?.cancel();
                  RunSurfaceProjector.projectSummary(
                    bridge: bridge,
                    surfaceId: surfaceId,
                    summary: s,
                    evidenceDetails: ref.read(toolEvidenceProvider),
                  );
              }

              return current.copyWith(
                completedAt: running ? null : DateTime.now(),
                running: running,
                activeStage: nextStage,
                completedStages: nextDone,
                events: nextEvents,
                summary: summary,
                failure: failure,
              );
            });
          },
          onError: (Object err) {
            _thoughtSub?.cancel();
            final message = err is AppError ? err.message : '$err';
            _updateTurn(
              sessionId,
              runId,
              (current) => current.copyWith(
                completedAt: DateTime.now(),
                running: false,
                failure: message,
              ),
            );
          },
        );
  }

  Future<void> stop() async {
    await _sub?.cancel();
    _sub = null;
    await _thoughtSub?.cancel();
    _thoughtSub = null;
    final active = state.activeSession;
    if (active == null) return;
    final idx = active.turns.lastIndexWhere((t) => t.running);
    if (idx < 0) return;
    _updateTurn(
      active.id,
      active.turns[idx].runId,
      (current) => current.copyWith(
        completedAt: DateTime.now(),
        running: false,
        interrupted: true,
      ),
    );
  }

  void clearError() {
    state = state.copyWith(errorBanner: null);
  }
}
