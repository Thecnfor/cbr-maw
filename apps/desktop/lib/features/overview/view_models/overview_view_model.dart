import 'package:cbr_maw_contracts/contracts_dart.dart';
import 'package:flutter/foundation.dart' show immutable;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/providers/sidecar_providers.dart';
import '../../../core/clock.dart';
import '../../../core/errors.dart';

@immutable
final class OverviewSnapshot {
  const OverviewSnapshot({
    this.info,
    this.infoError,
    this.health,
    this.healthError,
    this.cfsi = const [],
    this.latestDimensions = const {},
  });

  final WorkspaceInfoResult? info;
  final String? infoError;
  final List<HealthEntry>? health;
  final String? healthError;
  final List<({String date, double value})> cfsi;
  final Map<String, double> latestDimensions;
}

final overviewViewModelProvider =
    AsyncNotifierProvider<OverviewViewModel, OverviewSnapshot>(
      OverviewViewModel.new,
    );

final class OverviewViewModel extends AsyncNotifier<OverviewSnapshot> {
  @override
  Future<OverviewSnapshot> build() => _load();

  Future<void> refresh() async {
    state = const AsyncLoading();
    state = await AsyncValue.guard(_load);
  }

  Future<OverviewSnapshot> _load() async {
    final repo = ref.read(workspaceRepositoryProvider);
    WorkspaceInfoResult? info;
    String? infoError;
    try {
      info = await repo.workspaceInfo();
    } on AppError catch (e) {
      infoError = e.message;
    }

    List<HealthEntry>? health;
    String? healthError;
    try {
      health = await repo.sourcesHealth();
    } on AppError catch (e) {
      healthError = e.message;
    }

    var cfsi = const <({String date, double value})>[];
    final latestDims = <String, double>{};
    try {
      final result = await repo.query(
        view: DbView.cfsiHistory,
        asOf: Clock.asOfNow(),
        limit: 120,
      );
      final dateIdx = result.columns.indexOf('as_of');
      final valueIdx = result.columns.indexOf('cfsi');
      if (dateIdx >= 0 && valueIdx >= 0) {
        cfsi = [
          for (final row in result.rows)
            if (row[dateIdx] is String && row[valueIdx] is num)
              (
                date: row[dateIdx]! as String,
                value: (row[valueIdx]! as num).toDouble(),
              ),
        ];
      }
      if (result.rows.isNotEmpty) {
        final lastRow = result.rows.last;
        for (var i = 0; i < result.columns.length; i++) {
          final col = result.columns[i];
          if (col == 'as_of' || col == 'cfsi' || col == 'tau') continue;
          final val = lastRow[i];
          if (val is num) {
            latestDims[col] = val.toDouble();
          }
        }
      }
    } on AppError {
      cfsi = const [];
    }

    return OverviewSnapshot(
      info: info,
      infoError: infoError,
      health: health,
      healthError: healthError,
      cfsi: cfsi,
      latestDimensions: latestDims,
    );
  }
}
