import 'package:cbr_maw/app/bootstrap.dart';
import 'package:cbr_maw/app/preferences.dart';
import 'package:cbr_maw/app/providers/core_providers.dart';
import 'package:cbr_maw/core/secret_store.dart';
import 'package:cbr_maw/features/onboarding/views/welcome_view.dart';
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

  testWidgets('WelcomeView 展示密钥输入、三选一数据模式与跳过只读', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await UiPreferences.load();
    final secrets = FileSecretStore("/tmp/cbr_test_secrets");

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          uiPreferencesProvider.overrideWithValue(prefs),
          secretStoreProvider.overrideWithValue(secrets),
        ],
        child: shad.ShadcnApp(
          theme: CbrTheme.light(),
          home: CbrPaletteScope(
            palette: CbrPalette.light,
            child: const WelcomeView(),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('CBR-MAW 工作台初始化'), findsOneWidget);
    expect(find.text('投喂我的数据'), findsOneWidget);
    expect(find.text('跳过并只读浏览'), findsOneWidget);
    expect(find.text('进入研判工作台'), findsOneWidget);

    await tester.tap(find.text('进入研判工作台'));
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.textContaining('请输入主模型 API 密钥'), findsOneWidget);
    expect(secrets.read(SecretSlot.deepseek.key), completion(isNull));
    await tester.pumpWidget(const shad.SizedBox.shrink());
  });
}
