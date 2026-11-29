import 'package:cbr_maw/app/bootstrap.dart';
import 'package:cbr_maw/app/providers/core_providers.dart';
import 'package:cbr_maw/core/secret_store.dart';
import 'package:cbr_maw/features/investigation/views/investigation_view.dart';
import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

void main() {
  setUpAll(() {
    GoogleFonts.config.allowRuntimeFetching = false;
  });

  testWidgets('InvestigationView 空态启动台展示居中提问框与快捷芯片', (tester) async {
    final secrets = FileSecretStore("/tmp/cbr_test_secrets");
    await secrets.write(SecretSlot.deepseek.key, 'sk-test-1234');

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          secretStoreProvider.overrideWithValue(secrets),
          hasApiKeyProvider.overrideWith((_) async => true),
        ],
        child: shad.ShadcnApp(
          theme: CbrTheme.light(),
          home: CbrPaletteScope(
            palette: CbrPalette.light,
            child: const InvestigationView(),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('跨境风险协同研判'), findsOneWidget);
    expect(find.text('发起研判'), findsOneWidget);
    expect(find.text('主模型已就绪'), findsOneWidget);
    await tester.pumpWidget(const shad.SizedBox.shrink());
  });
}
