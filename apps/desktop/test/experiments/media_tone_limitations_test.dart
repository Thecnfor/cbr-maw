import 'package:cbr_maw/features/research/media_tone/limitations_card.dart';
import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

void main() {
  setUpAll(() {
    GoogleFonts.config.allowRuntimeFetching = false;
  });

  testWidgets('MediaToneLimitationsCard 渲染样本天数与显著性标签（零 Material）', (
    tester,
  ) async {
    await tester.pumpWidget(
      shad.ShadcnApp(
        theme: CbrTheme.light(),
        home: CbrPaletteScope(
          palette: CbrPalette.light,
          child: const MediaToneLimitationsCard(
            sampleDays: 120,
            positiveCount: 45,
            negativeCount: 75,
            deltaR2: 0.0123,
            pValue: 0.24,
            notes: ['样本量受限于单季度窗口'],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('MediaTone 增量检验局限'), findsOneWidget);
    expect(find.text('不显著 (p ≥ 0.05)'), findsOneWidget);
    expect(find.text('120 天'), findsOneWidget);
    expect(find.text('0.0123'), findsOneWidget);
  });
}
