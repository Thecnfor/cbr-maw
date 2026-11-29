import 'package:cbr_maw_contracts/contracts_dart.dart';
import 'package:flutter/foundation.dart' show immutable;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/inbox_log.dart';
import '../../../app/providers/sidecar_providers.dart';
import '../../../core/clock.dart';
import '../../../core/errors.dart';

@immutable
final class DataSpaceSnapshot {
  const DataSpaceSnapshot({
    this.sources = const [],
    this.health = const [],
    this.dataCards = const [],
    this.memoryStats = const {},
    this.memoryHits = const [],
    this.error,
  });

  final List<SourceLedgerEntry> sources;
  final List<HealthEntry> health;
  final List<SourceLedgerEntry> dataCards;
  final Map<String, Object?> memoryStats;
  final List<Map<String, Object?>> memoryHits;
  final String? error;
}

final dataSpaceViewModelProvider =
    AsyncNotifierProvider<DataSpaceViewModel, DataSpaceSnapshot>(
      DataSpaceViewModel.new,
    );

class DataSpaceViewModel extends AsyncNotifier<DataSpaceSnapshot> {
  @override
  Future<DataSpaceSnapshot> build() => _load();

  Future<void> refresh() async {
    state = const AsyncLoading();
    state = await AsyncValue.guard(_load);
  }

  Future<void> searchMemory(String query, {String? store}) async {
    final prev = state.asData?.value ?? const DataSpaceSnapshot();
    final repo = ref.read(workspaceRepositoryProvider);
    try {
      final hits = await repo.memorySearch(
        asOf: Clock.asOfNow(),
        query: query,
        store: store,
      );
      state = AsyncData(
        DataSpaceSnapshot(
          sources: prev.sources,
          health: prev.health,
          dataCards: prev.dataCards,
          memoryStats: prev.memoryStats,
          memoryHits: hits,
        ),
      );
    } on AppError catch (e) {
      state = AsyncData(
        DataSpaceSnapshot(
          sources: prev.sources,
          health: prev.health,
          dataCards: prev.dataCards,
          memoryStats: prev.memoryStats,
          error: e.message,
        ),
      );
    }
  }

  Future<void> ingestFiles(List<String> paths) async {
    if (paths.isEmpty) return;
    final services = ref.read(desktopServicesProvider);
    await InboxUploader.of(services).ingestAll(paths);
    await refresh();
  }

  Future<DataSpaceSnapshot> _load() async {
    final repo = ref.read(workspaceRepositoryProvider);
    var sources = const <SourceLedgerEntry>[];
    var health = const <HealthEntry>[];
    var dataCards = const <SourceLedgerEntry>[];
    var memoryStats = const <String, Object?>{};
    String? error;

    try {
      sources = await repo.sources();
    } on AppError catch (e) {
      error ??= e.message;
    }
    try {
      health = await repo.sourcesHealth();
    } on AppError {
      // 忽略单路失败
    }
    try {
      dataCards = await repo.dataCards();
    } on AppError {
      // 忽略
    }
    try {
      memoryStats = await repo.memoryStats();
    } on AppError {
      // 忽略
    }

    return DataSpaceSnapshot(
      sources: sources,
      health: health,
      dataCards: dataCards,
      memoryStats: memoryStats,
      error: error,
    );
  }
}
