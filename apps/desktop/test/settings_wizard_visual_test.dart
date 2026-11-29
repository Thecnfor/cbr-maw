import 'package:cbr_maw/app/preferences.dart';
import 'package:cbr_maw/app/providers/core_providers.dart';
import 'package:cbr_maw/core/paths.dart';
import 'package:cbr_maw/core/secret_store.dart';
import 'package:cbr_maw/features/system/views/system_space_view.dart';
import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUpAll(() {
    GoogleFonts.config.allowRuntimeFetching = false;
  });

  testWidgets('SystemSpaceView 展示密钥管理、三态主题与涨跌配色', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await UiPreferences.load();
    final secrets = FileSecretStore("/tmp/cbr_test_secrets");
    final paths = AppPaths.resolve(const []);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          uiPreferencesProvider.overrideWithValue(prefs),
          secretStoreProvider.overrideWithValue(secrets),
          appPathsProvider.overrideWithValue(paths),
        ],
        child: shad.ShadcnApp(
          theme: CbrTheme.dark(),
          home: CbrPaletteScope(
            palette: CbrPalette.dark,
            child: const SystemSpaceView(),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('系统'), findsOneWidget);
    expect(find.text('模型密钥（OS 原生安全存储）'), findsOneWidget);
    expect(find.text('主题模式'), findsOneWidget);
    expect(find.text('涨跌配色约定'), findsOneWidget);
    expect(find.text('隐私与数据边界'), findsOneWidget);
  });
}
