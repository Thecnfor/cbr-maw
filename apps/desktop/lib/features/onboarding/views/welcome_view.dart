import 'dart:math' as math;
import 'dart:ui';

import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

import '../../../app/routes.dart';
import '../../../app/widgets/llm_config_panel.dart';
import '../../../app/widgets/permission_config_card.dart';
import '../view_models/welcome_view_model.dart';

/// 首次启动全屏沉浸式三步引导：极光流体背景 + 无边框 Hero 揭幕 → 实时监测与权限 → AI 引擎配置。
final class WelcomeView extends ConsumerStatefulWidget {
  const WelcomeView({super.key});

  @override
  ConsumerState<WelcomeView> createState() => _WelcomeViewState();
}

final class _WelcomeViewState extends ConsumerState<WelcomeView>
    with SingleTickerProviderStateMixin {
  final _keyController = TextEditingController();
  late final AnimationController _auroraCtrl;
  Offset _mouseNorm = const Offset(0.5, 0.5);

  @override
  void initState() {
    super.initState();
    _auroraCtrl = AnimationController(
      vsync: this,
      duration: const Duration(seconds: 18),
    )..repeat();
  }

  @override
  void dispose() {
    _auroraCtrl.dispose();
    _keyController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final vm = ref.watch(welcomeViewModelProvider);
    final p = CbrPalette.of(context);

    return MouseRegion(
      onHover: (event) {
        final size = MediaQuery.sizeOf(context);
        if (size.width > 0 && size.height > 0) {
          setState(() {
            _mouseNorm = Offset(
              (event.position.dx / size.width).clamp(0.0, 1.0),
              (event.position.dy / size.height).clamp(0.0, 1.0),
            );
          });
        }
      },
      child: Stack(
        fit: StackFit.expand,
        children: [
          ColoredBox(color: p.surfaceSunken),
          TweenAnimationBuilder<double>(
            tween: Tween<double>(end: vm.step.toDouble()),
            duration: const Duration(milliseconds: 900),
            curve: Curves.easeOutCubic,
            builder: (context, stepValue, _) => AnimatedBuilder(
              animation: _auroraCtrl,
              builder: (context, _) => CustomPaint(
                painter: _AuroraMeshPainter(
                  progress: _auroraCtrl.value,
                  stepValue: stepValue,
                  mouseNorm: _mouseNorm,
                  isDark: p.isDark,
                ),
              ),
            ),
          ),
          Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.symmetric(
                horizontal: CbrSpace.s6,
                vertical: CbrSpace.s6,
              ),
              child: AnimatedSwitcher(
                duration: const Duration(milliseconds: 360),
                switchInCurve: Curves.easeOutCubic,
                switchOutCurve: Curves.easeInCubic,
                transitionBuilder: (child, anim) {
                  return FadeTransition(
                    opacity: anim,
                    child: SlideTransition(
                      position: Tween<Offset>(
                        begin: const Offset(0, 0.04),
                        end: Offset.zero,
                      ).animate(anim),
                      child: child,
                    ),
                  );
                },
                child: switch (vm.step) {
                  0 => _HeroStage(
                    key: const ValueKey('hero-stage'),
                    onStart: () =>
                        ref.read(welcomeViewModelProvider.notifier).nextStep(),
                    onSkip: () async {
                      await ref
                          .read(welcomeViewModelProvider.notifier)
                          .skipReadOnly();
                      if (context.mounted) context.go(Routes.investigation);
                    },
                  ),
                  1 => _GlassStageContainer(
                    key: const ValueKey('domains-stage'),
                    step: 1,
                    child: _DomainsAndPermissionStep(
                      state: vm,
                      onToggleDomain: (id) => ref
                          .read(welcomeViewModelProvider.notifier)
                          .toggleDomain(id),
                      onModeChanged: (m) => ref
                          .read(welcomeViewModelProvider.notifier)
                          .setPermissionMode(m),
                      onCustomGroupsChanged: (g) => ref
                          .read(welcomeViewModelProvider.notifier)
                          .setCustomGroups(g),
                      onBack: () => ref
                          .read(welcomeViewModelProvider.notifier)
                          .prevStep(),
                      onNext: () => ref
                          .read(welcomeViewModelProvider.notifier)
                          .nextStep(),
                    ),
                  ),
                  _ => _GlassStageContainer(
                    key: const ValueKey('ai-stage'),
                    step: 2,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text(
                          '连接 AI 研判引擎',
                          style: CbrType.headline2.copyWith(
                            color: p.textPrimary,
                          ),
                        ),
                        const SizedBox(height: CbrSpace.s1),
                        Text(
                          '选择常用模型平台或一键拉取可用模型，密钥仅加密保存在您的电脑本地。',
                          style: CbrType.caption.copyWith(
                            color: p.textSecondary,
                          ),
                        ),
                        const SizedBox(height: CbrSpace.s5),
                        LlmConfigPanel(
                          config: vm.llmConfig,
                          keyController: _keyController,
                          onConfigChanged: (cfg) => ref
                              .read(welcomeViewModelProvider.notifier)
                              .setLlmConfig(cfg),
                        ),
                        if (vm.error != null) ...[
                          const SizedBox(height: CbrSpace.s3),
                          Text(
                            vm.error!,
                            style: CbrType.caption.copyWith(
                              color: p.statusOf(CbrStatusTone.danger).ink,
                            ),
                          ),
                        ],
                        const SizedBox(height: CbrSpace.s6),
                        Row(
                          children: [
                            shad.OutlineButton(
                              onPressed: vm.saving
                                  ? null
                                  : () => ref
                                        .read(welcomeViewModelProvider.notifier)
                                        .prevStep(),
                              leading: const Icon(
                                LucideIcons.arrowLeft,
                                size: 14,
                              ),
                              child: const Text('上一步'),
                            ),
                            const SizedBox(width: CbrSpace.s2),
                            shad.GhostButton(
                              onPressed: vm.saving
                                  ? null
                                  : () async {
                                      await ref
                                          .read(
                                            welcomeViewModelProvider.notifier,
                                          )
                                          .skipReadOnly();
                                      if (context.mounted) {
                                        context.go(Routes.investigation);
                                      }
                                    },
                              child: const Text('稍后配置'),
                            ),
                            const Spacer(),
                            shad.PrimaryButton(
                              onPressed: vm.saving
                                  ? null
                                  : () async {
                                      final ok = await ref
                                          .read(
                                            welcomeViewModelProvider.notifier,
                                          )
                                          .saveAndEnter(_keyController.text);
                                      if (ok && context.mounted) {
                                        context.go(Routes.investigation);
                                      }
                                    },
                              trailing: const Icon(
                                LucideIcons.arrowRight,
                                size: 14,
                              ),
                              child: Text(
                                vm.saving ? '正在保存…' : '进入研判工作台',
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                },
              ),
            ),
          ),
        ],
      ),
    );
  }
}

final class _AuroraMeshPainter extends CustomPainter {
  const _AuroraMeshPainter({
    required this.progress,
    required this.stepValue,
    required this.mouseNorm,
    required this.isDark,
  });

  final double progress;
  final double stepValue;
  final Offset mouseNorm;
  final bool isDark;

  static Color _lerp3(Color a, Color b, Color c, double t) {
    final clamped = t.clamp(0.0, 2.0);
    if (clamped <= 1.0) {
      return Color.lerp(a, b, clamped)!;
    }
    return Color.lerp(b, c, clamped - 1.0)!;
  }

  @override
  void paint(Canvas canvas, Size size) {
    final angle = progress * 2 * math.pi;
    final parallax = Offset(
      (mouseNorm.dx - 0.5) * 72,
      (mouseNorm.dy - 0.5) * 72,
    );

    void drawOrb(Offset baseCenter, double radius, Color color) {
      final center = baseCenter + parallax;
      final paint = Paint()
        ..shader = RadialGradient(
          colors: [color, color.withValues(alpha: 0)],
        ).createShader(Rect.fromCircle(center: center, radius: radius));
      canvas.drawCircle(center, radius, paint);
    }

    final alphaScale = isDark ? 1.0 : 0.45;
    final c1 = _lerp3(
      const Color(0xFF4F46E5),
      const Color(0xFF059669),
      const Color(0xFF7C3AED),
      stepValue,
    );
    final c2 = _lerp3(
      const Color(0xFF2563EB),
      const Color(0xFF0D9488),
      const Color(0xFFD97706),
      stepValue,
    );
    final c3 = _lerp3(
      const Color(0xFF7C3AED),
      const Color(0xFF0284C7),
      const Color(0xFF4F46E5),
      stepValue,
    );

    drawOrb(
      Offset(
        size.width * (0.28 + 0.08 * math.sin(angle)),
        size.height * (0.26 + 0.06 * math.cos(angle)),
      ),
      size.shortestSide * 0.58,
      c1.withValues(alpha: 0.24 * alphaScale),
    );
    drawOrb(
      Offset(
        size.width * (0.74 + 0.07 * math.cos(angle * 0.8)),
        size.height * (0.35 + 0.09 * math.sin(angle * 0.8)),
      ),
      size.shortestSide * 0.52,
      c2.withValues(alpha: 0.20 * alphaScale),
    );
    drawOrb(
      Offset(
        size.width * (0.52 + 0.06 * math.sin(angle * 1.2)),
        size.height * (0.78 + 0.05 * math.cos(angle * 1.2)),
      ),
      size.shortestSide * 0.54,
      c3.withValues(alpha: 0.18 * alphaScale),
    );

    // 精细坐标点阵网格
    final dotPaint = Paint()
      ..color = (isDark ? const Color(0xFFFFFFFF) : const Color(0xFF000000))
          .withValues(alpha: 0.05);
    const step = 32.0;
    for (var x = step / 2; x < size.width; x += step) {
      for (var y = step / 2; y < size.height; y += step) {
        canvas.drawCircle(Offset(x, y), 1.0, dotPaint);
      }
    }
  }

  @override
  bool shouldRepaint(covariant _AuroraMeshPainter old) =>
      old.progress != progress ||
      old.stepValue != stepValue ||
      old.mouseNorm != mouseNorm ||
      old.isDark != isDark;
}

final class _HeroStage extends StatelessWidget {
  const _HeroStage({
    super.key,
    required this.onStart,
    required this.onSkip,
  });

  final VoidCallback onStart;
  final VoidCallback onSkip;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 920),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
            decoration: BoxDecoration(
              color: p.surfaceBase.withValues(alpha: 0.72),
              borderRadius: CbrRadius.pillAll,
              border: Border.all(
                color: p.borderDefault,
                width: CbrBorder.hairline,
              ),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 7,
                  height: 7,
                  decoration: BoxDecoration(
                    color: p.statusOf(CbrStatusTone.ok).solid,
                    shape: BoxShape.circle,
                  ),
                ),
                const SizedBox(width: 8),
                Text(
                  'CBR-MAW · 跨境金融多智能体研判台',
                  style: CbrType.caption.copyWith(color: p.textSecondary),
                ),
              ],
            ),
          ),
          const SizedBox(height: CbrSpace.s6),
          Text(
            '洞见跨境风险\n多方协同，穿透迷雾',
            textAlign: TextAlign.center,
            style: TextStyle(
              fontSize: 44,
              fontWeight: FontWeight.w700,
              height: 1.18,
              letterSpacing: -0.8,
              color: p.textPrimary,
            ),
          ),
          const SizedBox(height: CbrSpace.s4),
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 560),
            child: Text(
              '把分散的宏观利率、汇率波动与市场舆情，转化为多方视角交叉复核的清晰决策依据。',
              textAlign: TextAlign.center,
              style: CbrType.body.copyWith(
                fontSize: 15,
                height: 1.6,
                color: p.textSecondary,
              ),
            ),
          ),
          const SizedBox(height: CbrSpace.s7),
          Row(
            children: const [
              Expanded(
                child: _GlassFeatureCard(
                  icon: LucideIcons.users,
                  title: '三方协同会诊',
                  subtitle: '融资方、投资方、监管方独立研判并交叉质询，拒绝单一视角盲区。',
                ),
              ),
              SizedBox(width: CbrSpace.s4),
              Expanded(
                child: _GlassFeatureCard(
                  icon: LucideIcons.activity,
                  title: '全球实时监测',
                  subtitle: '内置多源实时采集引擎，自动追踪跨境利率、汇率、资金流与财经动态。',
                ),
              ),
              SizedBox(width: CbrSpace.s4),
              Expanded(
                child: _GlassFeatureCard(
                  icon: LucideIcons.shieldCheck,
                  title: '全链本地隐私',
                  subtitle: '数据、密钥与分析记忆全部留在本机，每条结论均附可查证数据依据。',
                ),
              ),
            ],
          ),
          const SizedBox(height: CbrSpace.s7),
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              shad.PrimaryButton(
                onPressed: onStart,
                trailing: const Icon(LucideIcons.arrowRight, size: 15),
                child: const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  child: Text('开启研判之旅'),
                ),
              ),
              const SizedBox(width: CbrSpace.s3),
              shad.GhostButton(
                onPressed: onSkip,
                child: const Text('先跳过，直接进入'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

final class _GlassFeatureCard extends StatefulWidget {
  const _GlassFeatureCard({
    required this.icon,
    required this.title,
    required this.subtitle,
  });

  final IconData icon;
  final String title;
  final String subtitle;

  @override
  State<_GlassFeatureCard> createState() => _GlassFeatureCardState();
}

final class _GlassFeatureCardState extends State<_GlassFeatureCard> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    return MouseRegion(
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: ClipRRect(
        borderRadius: CbrRadius.lgAll,
        child: BackdropFilter(
          filter: ImageFilter.blur(sigmaX: 16, sigmaY: 16),
          child: AnimatedContainer(
            duration: CbrMotion.fast,
            padding: const EdgeInsets.all(CbrSpace.s5),
            decoration: BoxDecoration(
              color: (_hovered ? p.surfaceRaised : p.surfaceBase).withValues(
                alpha: 0.72,
              ),
              borderRadius: CbrRadius.lgAll,
              border: Border.all(
                color: _hovered ? p.borderStrong : p.borderDefault,
                width: CbrBorder.hairline,
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(widget.icon, size: 20, color: p.textPrimary),
                const SizedBox(height: CbrSpace.s3),
                Text(
                  widget.title,
                  style: CbrType.title.copyWith(color: p.textPrimary),
                ),
                const SizedBox(height: CbrSpace.s2),
                Text(
                  widget.subtitle,
                  style: CbrType.caption.copyWith(
                    height: 1.55,
                    color: p.textSecondary,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

final class _GlassStageContainer extends StatelessWidget {
  const _GlassStageContainer({
    super.key,
    required this.step,
    required this.child,
  });

  final int step;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 780),
      child: ClipRRect(
        borderRadius: CbrRadius.lgAll,
        child: BackdropFilter(
          filter: ImageFilter.blur(sigmaX: 20, sigmaY: 20),
          child: Container(
            padding: const EdgeInsets.all(32),
            decoration: BoxDecoration(
              color: p.surfaceBase.withValues(alpha: 0.84),
              borderRadius: CbrRadius.lgAll,
              border: Border.all(
                color: p.borderDefault,
                width: CbrBorder.hairline,
              ),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    for (var i = 0; i < 3; i++) ...[
                      Expanded(
                        child: AnimatedContainer(
                          duration: CbrMotion.fast,
                          height: 3,
                          decoration: BoxDecoration(
                            color: i <= step ? p.textPrimary : p.borderDefault,
                            borderRadius: CbrRadius.pillAll,
                          ),
                        ),
                      ),
                      if (i < 2) const SizedBox(width: CbrSpace.s2),
                    ],
                    const SizedBox(width: CbrSpace.s3),
                    Text(
                      '${step + 1} / 3',
                      style: CbrType.caption.copyWith(color: p.textTertiary),
                    ),
                  ],
                ),
                const SizedBox(height: CbrSpace.s5),
                child,
              ],
            ),
          ),
        ),
      ),
    );
  }
}

final class _DomainsAndPermissionStep extends StatelessWidget {
  const _DomainsAndPermissionStep({
    required this.state,
    required this.onToggleDomain,
    required this.onModeChanged,
    required this.onCustomGroupsChanged,
    required this.onBack,
    required this.onNext,
  });

  final WelcomeState state;
  final ValueChanged<String> onToggleDomain;
  final ValueChanged<dynamic> onModeChanged;
  final ValueChanged<dynamic> onCustomGroupsChanged;
  final VoidCallback onBack;
  final VoidCallback onNext;

  static const _domains = <(String, String, String, IconData)>[
    ('rates', '主权利率与信用利差', '中美 10Y/2Y 国债收益率、AA 信用利差', LucideIcons.trendingUp),
    ('fx', '跨境汇率与离岸波动', 'USD/CNH 离岸汇率、VIX 恐慌指数', LucideIcons.globe),
    ('equity', '核心股市与跨市场溢价', '沪深 300、标普 500、恒生 AH 溢价', LucideIcons.barChart2),
    ('capital', '跨境资本流动', '北向资金净流入、跨境联动压力', LucideIcons.arrowLeftRight),
    ('news', '全球财经与政策资讯', '美联储公告、华尔街日报市场动态', LucideIcons.newspaper),
  ];

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          '开启实时监测与关注领域',
          style: CbrType.headline2.copyWith(color: p.textPrimary),
        ),
        const SizedBox(height: CbrSpace.s1),
        Text(
          '内置实时采集引擎将自动更新所选维度；全局研究记忆默认开启，可在系统设置中调整。',
          style: CbrType.caption.copyWith(color: p.textSecondary),
        ),
        const SizedBox(height: CbrSpace.s4),
        Wrap(
          spacing: CbrSpace.s2,
          runSpacing: CbrSpace.s2,
          children: [
            for (final (id, title, sub, icon) in _domains)
              _DomainChipCard(
                icon: icon,
                title: title,
                subtitle: sub,
                selected: state.watchedDomains.contains(id),
                onTap: () => onToggleDomain(id),
              ),
          ],
        ),
        const SizedBox(height: CbrSpace.s5),
        Text(
          '智能体工具授权模式',
          style: CbrType.labelStrong.copyWith(color: p.textPrimary),
        ),
        const SizedBox(height: CbrSpace.s2),
        PermissionConfigCard(
          mode: state.permissionMode,
          customGroups: state.customGroups,
          onModeChanged: (m) => onModeChanged(m),
          onCustomGroupsChanged: (g) => onCustomGroupsChanged(g),
        ),
        const SizedBox(height: CbrSpace.s6),
        Row(
          children: [
            shad.OutlineButton(
              onPressed: onBack,
              leading: const Icon(LucideIcons.arrowLeft, size: 14),
              child: const Text('上一步'),
            ),
            const Spacer(),
            shad.PrimaryButton(
              onPressed: onNext,
              trailing: const Icon(LucideIcons.arrowRight, size: 14),
              child: const Text('下一步'),
            ),
          ],
        ),
      ],
    );
  }
}

final class _DomainChipCard extends StatefulWidget {
  const _DomainChipCard({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.selected,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final bool selected;
  final VoidCallback onTap;

  @override
  State<_DomainChipCard> createState() => _DomainChipCardState();
}

final class _DomainChipCardState extends State<_DomainChipCard> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    return MouseRegion(
      cursor: SystemMouseCursors.click,
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: widget.onTap,
        child: AnimatedContainer(
          duration: CbrMotion.fast,
          width: 332,
          padding: const EdgeInsets.all(CbrSpace.s3),
          decoration: BoxDecoration(
            color: widget.selected
                ? p.surfaceHover
                : (_hovered ? p.surfaceRaised : p.surfaceInset),
            borderRadius: CbrRadius.mdAll,
            border: Border.all(
              color: widget.selected
                  ? p.textPrimary
                  : (_hovered ? p.borderStrong : p.borderSubtle),
              width: CbrBorder.hairline,
            ),
          ),
          child: Row(
            children: [
              Icon(
                widget.icon,
                size: 17,
                color: widget.selected ? p.textPrimary : p.textSecondary,
              ),
              const SizedBox(width: CbrSpace.s3),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      widget.title,
                      style: CbrType.labelStrong.copyWith(color: p.textPrimary),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      widget.subtitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: CbrType.caption.copyWith(color: p.textTertiary),
                    ),
                  ],
                ),
              ),
              if (widget.selected)
                Icon(LucideIcons.check, size: 15, color: p.textPrimary),
            ],
          ),
        ),
      ),
    );
  }
}
