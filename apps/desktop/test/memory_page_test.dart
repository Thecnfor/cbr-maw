import 'package:cbr_maw/app/inbox_log.dart';
import 'package:cbr_maw/app/providers/sidecar_providers.dart';
import 'package:cbr_maw/features/data/view_models/data_space_view_model.dart';
import 'package:cbr_maw/features/data/views/data_space_view.dart';
import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

void main() {
  setUpAll(() {
    GoogleFonts.config.allowRuntimeFetching = false;
  });

  testWidgets('DataSpaceView(initialTab: 3) 展示三库记忆检索界面', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          inboxLogProvider.overrideWithValue(InboxLog()),
          dataSpaceViewModelProvider.overrideWith(
            () => _FakeDataSpaceViewModel(),
          ),
        ],
        child: shad.ShadcnApp(
          theme: CbrTheme.light(),
          home: CbrPaletteScope(
            palette: CbrPalette.light,
            child: const DataSpaceView(initialTab: 3),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('三库记忆'), findsOneWidget);
    expect(find.text('检索'), findsOneWidget);
  });
}

final class _FakeDataSpaceViewModel extends DataSpaceViewModel {
  @override
  Future<DataSpaceSnapshot> build() async =>
      const DataSpaceSnapshot(memoryStats: {'llr': 12, 'hlr': 4});
}
