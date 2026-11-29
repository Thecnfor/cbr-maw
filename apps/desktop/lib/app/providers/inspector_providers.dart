import 'package:flutter/foundation.dart' show immutable;
import 'package:flutter_riverpod/flutter_riverpod.dart';

enum InspectorTab { trace, evidence }

@immutable
final class InspectorState {
  const InspectorState({
    this.open = true,
    this.tab = InspectorTab.trace,
    this.selectedEvidenceId,
  });

  final bool open;
  final InspectorTab tab;
  final String? selectedEvidenceId;

  InspectorState copyWith({
    bool? open,
    InspectorTab? tab,
    String? selectedEvidenceId,
  }) => InspectorState(
    open: open ?? this.open,
    tab: tab ?? this.tab,
    selectedEvidenceId: selectedEvidenceId ?? this.selectedEvidenceId,
  );
}

final inspectorProvider = NotifierProvider<InspectorNotifier, InspectorState>(
  InspectorNotifier.new,
);

final class InspectorNotifier extends Notifier<InspectorState> {
  @override
  InspectorState build() => const InspectorState();

  void toggleOpen() => state = state.copyWith(open: !state.open);

  void selectTab(InspectorTab tab) =>
      state = state.copyWith(open: true, tab: tab);

  void inspectEvidence(String evidenceId) => state = InspectorState(
    open: true,
    tab: InspectorTab.evidence,
    selectedEvidenceId: evidenceId,
  );

  void close() => state = state.copyWith(open: false);
}
