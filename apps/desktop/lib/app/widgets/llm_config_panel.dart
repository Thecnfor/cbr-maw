import 'package:cbr_maw_design_system/cbr_maw_design_system.dart';
import 'package:flutter/widgets.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

import '../../core/llm_presets.dart';

/// 可复用的 AI 模型配置面板：协议切换 · 平台预设 · 模型选择 + 自动拉取 · 仅折叠 URL · 高级按角色分配。
final class LlmConfigPanel extends StatefulWidget {
  const LlmConfigPanel({
    super.key,
    required this.config,
    required this.keyController,
    required this.onConfigChanged,
    this.keyPlaceholder,
    this.fallbackApiKey,
  });

  final LlmRuntimeConfig config;
  final TextEditingController keyController;
  final ValueChanged<LlmRuntimeConfig> onConfigChanged;
  final String? keyPlaceholder;
  final Future<String?> Function()? fallbackApiKey;

  @override
  State<LlmConfigPanel> createState() => _LlmConfigPanelState();
}

final class _LlmConfigPanelState extends State<LlmConfigPanel> {
  late TextEditingController _baseUrlCtrl;
  late TextEditingController _modelCtrl;
  late String _selectedPresetId;
  bool _showUrl = false;
  bool _showRoleModels = false;
  bool _fetchingModels = false;
  String? _fetchStatus;
  List<String> _fetchedModels = const [];

  static const _roles = <(String, String)>[
    ('regulator', '监管方视角'),
    ('investor', '投资方视角'),
    ('financing', '融资方视角'),
    ('cross_validator', '交叉复核'),
  ];

  @override
  void initState() {
    super.initState();
    _baseUrlCtrl = TextEditingController(text: widget.config.baseUrl);
    _modelCtrl = TextEditingController(text: widget.config.model);
    _selectedPresetId = _resolvePresetFromConfig(widget.config).id;
  }

  @override
  void didUpdateWidget(covariant LlmConfigPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.config.baseUrl != widget.config.baseUrl &&
        _baseUrlCtrl.text != widget.config.baseUrl) {
      _baseUrlCtrl.text = widget.config.baseUrl;
    }
    if (oldWidget.config.model != widget.config.model &&
        _modelCtrl.text != widget.config.model) {
      _modelCtrl.text = widget.config.model;
    }
  }

  @override
  void dispose() {
    _baseUrlCtrl.dispose();
    _modelCtrl.dispose();
    super.dispose();
  }

  LlmPreset _resolvePresetFromConfig(LlmRuntimeConfig cfg) {
    final normBase = cfg.baseUrl.trim().replaceAll(RegExp(r'/+$'), '');
    for (final p in kLlmPresets) {
      if (p.protocol == cfg.protocol && !p.isCustom && p.baseUrl == normBase) {
        return p;
      }
    }
    return kLlmPresets.firstWhere(
      (p) => p.protocol == cfg.protocol && p.isCustom,
    );
  }

  LlmPreset _activePreset() => kLlmPresets.firstWhere(
    (p) => p.id == _selectedPresetId,
    orElse: () => _resolvePresetFromConfig(widget.config),
  );

  List<String> _availableModels(LlmPreset preset) {
    final set = <String>{
      if (widget.config.model.trim().isNotEmpty) widget.config.model.trim(),
      ...preset.curatedModels,
      ..._fetchedModels,
    };
    return set.toList();
  }

  Future<void> _fetchModels() async {
    setState(() {
      _fetchingModels = true;
      _fetchStatus = null;
    });
    try {
      var apiKey = widget.keyController.text.trim();
      if (apiKey.isEmpty && widget.fallbackApiKey != null) {
        apiKey = (await widget.fallbackApiKey!())?.trim() ?? '';
      }
      final list = await LlmModelFetcher.fetchModels(
        protocol: widget.config.protocol,
        baseUrl: _baseUrlCtrl.text,
        apiKey: apiKey,
      );
      if (!mounted) return;
      setState(() {
        _fetchingModels = false;
        _fetchedModels = list;
        _fetchStatus = list.isEmpty
            ? '接口未返回模型列表，可手动输入模型名'
            : '已获取 ${list.length} 个可用模型';
      });
      if (list.isNotEmpty && !list.contains(widget.config.model)) {
        widget.onConfigChanged(widget.config.copyWith(model: list.first));
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _fetchingModels = false;
        _fetchStatus = '获取失败：$e';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final cfg = widget.config;
    final presets = kLlmPresets
        .where((e) => e.protocol == cfg.protocol)
        .toList();
    final activePreset = _activePreset();
    final models = _availableModels(activePreset);
    final urlExpanded = _showUrl || activePreset.isCustom;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('接口协议', style: CbrType.labelStrong.copyWith(color: p.textPrimary)),
        const SizedBox(height: CbrSpace.s2),
        CbrSegmentedTabs(
          tabs: const ['OpenAI 兼容', 'Anthropic 兼容'],
          selectedIndex: cfg.protocol == LlmProtocol.openai ? 0 : 1,
          onSelect: (i) {
            final proto = i == 0 ? LlmProtocol.openai : LlmProtocol.anthropic;
            final first = kLlmPresets.firstWhere((e) => e.protocol == proto);
            setState(() {
              _selectedPresetId = first.id;
              _baseUrlCtrl.text = first.baseUrl;
              _modelCtrl.text = first.defaultModel;
              _fetchedModels = const [];
              _fetchStatus = null;
            });
            widget.onConfigChanged(
              cfg.copyWith(
                protocol: proto,
                baseUrl: first.baseUrl,
                model: first.defaultModel,
              ),
            );
          },
        ),
        const SizedBox(height: CbrSpace.s4),
        Text(
          '快速选择平台',
          style: CbrType.labelStrong.copyWith(color: p.textPrimary),
        ),
        const SizedBox(height: CbrSpace.s2),
        Wrap(
          spacing: CbrSpace.s2,
          runSpacing: CbrSpace.s2,
          children: [
            for (final preset in presets)
              _HoverPill(
                label: preset.label,
                selected: activePreset.id == preset.id,
                onTap: () {
                  setState(() {
                    _selectedPresetId = preset.id;
                    _baseUrlCtrl.text = preset.baseUrl;
                    _modelCtrl.text = preset.defaultModel;
                    _fetchedModels = const [];
                    _fetchStatus = null;
                  });
                  widget.onConfigChanged(
                    cfg.copyWith(
                      protocol: preset.protocol,
                      baseUrl: preset.baseUrl,
                      model: preset.defaultModel,
                    ),
                  );
                },
              ),
          ],
        ),
        const SizedBox(height: CbrSpace.s4),
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(
              'API 密钥',
              style: CbrType.labelStrong.copyWith(color: p.textPrimary),
            ),
            MouseRegion(
              cursor: SystemMouseCursors.click,
              child: GestureDetector(
                onTap: () => setState(() => _showUrl = !_showUrl),
                child: Text(
                  urlExpanded ? '收起接口地址' : '修改接口地址',
                  style: CbrType.caption.copyWith(color: p.textSecondary),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: CbrSpace.s2),
        shad.TextField(
          controller: widget.keyController,
          obscureText: true,
          placeholder: Text(
            widget.keyPlaceholder ??
                (cfg.protocol == LlmProtocol.anthropic ? 'sk-ant-…' : 'sk-…'),
          ),
        ),
        if (urlExpanded) ...[
          const SizedBox(height: CbrSpace.s3),
          Text(
            '接口地址（Base URL）',
            style: CbrType.caption.copyWith(color: p.textSecondary),
          ),
          const SizedBox(height: CbrSpace.s1),
          shad.TextField(
            controller: _baseUrlCtrl,
            placeholder: const Text('https://api.deepseek.com/v1'),
            onChanged: (v) =>
                widget.onConfigChanged(cfg.copyWith(baseUrl: v.trim())),
          ),
        ],
        const SizedBox(height: CbrSpace.s4),
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(
              '主研判模型',
              style: CbrType.labelStrong.copyWith(color: p.textPrimary),
            ),
            shad.OutlineButton(
              density: shad.ButtonDensity.compact,
              onPressed: _fetchingModels ? null : _fetchModels,
              leading: Icon(
                LucideIcons.refreshCw,
                size: 12,
                color: p.textSecondary,
              ),
              child: Text(_fetchingModels ? '获取中…' : '自动获取模型'),
            ),
          ],
        ),
        const SizedBox(height: CbrSpace.s2),
        Row(
          children: [
            if (models.isNotEmpty)
              Expanded(
                flex: 3,
                child: shad.Select<String>(
                  value: models.contains(cfg.model) ? cfg.model : models.first,
                  onChanged: (v) {
                    if (v != null) {
                      widget.onConfigChanged(cfg.copyWith(model: v));
                    }
                  },
                  itemBuilder: (context, item) => Text(item),
                  popup: shad.SelectPopup(
                    items: shad.SelectItemList(
                      children: [
                        for (final m in models)
                          shad.SelectItemButton(value: m, child: Text(m)),
                      ],
                    ),
                  ).call,
                ),
              ),
            if (models.isNotEmpty) const SizedBox(width: CbrSpace.s2),
            Expanded(
              flex: 2,
              child: shad.TextField(
                controller: _modelCtrl,
                placeholder: const Text('或手动输入模型名'),
                onChanged: (v) =>
                    widget.onConfigChanged(cfg.copyWith(model: v.trim())),
              ),
            ),
          ],
        ),
        if (_fetchStatus != null) ...[
          const SizedBox(height: CbrSpace.s1),
          Text(
            _fetchStatus!,
            style: CbrType.caption.copyWith(color: p.textTertiary),
          ),
        ],
        const SizedBox(height: CbrSpace.s4),
        Container(
          decoration: BoxDecoration(
            color: p.surfaceInset,
            borderRadius: CbrRadius.mdAll,
            border: Border.all(
              color: p.borderSubtle,
              width: CbrBorder.hairline,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              MouseRegion(
                cursor: SystemMouseCursors.click,
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () =>
                      setState(() => _showRoleModels = !_showRoleModels),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: CbrSpace.s3,
                      vertical: CbrSpace.s2 + 2,
                    ),
                    child: Row(
                      children: [
                        Icon(
                          _showRoleModels
                              ? LucideIcons.chevronDown
                              : LucideIcons.chevronRight,
                          size: 14,
                          color: p.textSecondary,
                        ),
                        const SizedBox(width: CbrSpace.s2),
                        Text(
                          '高级配置：按角色分配模型',
                          style: CbrType.caption.copyWith(color: p.textPrimary),
                        ),
                        const Spacer(),
                        Text(
                          cfg.roleModels.isEmpty
                              ? '全部跟随主模型'
                              : '已单独指定 ${cfg.roleModels.length} 项',
                          style: CbrType.caption.copyWith(
                            color: p.textTertiary,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              if (_showRoleModels)
                Padding(
                  padding: const EdgeInsets.fromLTRB(
                    CbrSpace.s3,
                    0,
                    CbrSpace.s3,
                    CbrSpace.s3,
                  ),
                  child: Column(
                    children: [
                      for (final (roleId, roleLabel) in _roles) ...[
                        const SizedBox(height: CbrSpace.s2),
                        Row(
                          children: [
                            SizedBox(
                              width: 100,
                              child: Text(
                                roleLabel,
                                style: CbrType.caption.copyWith(
                                  color: p.textSecondary,
                                ),
                              ),
                            ),
                            Expanded(
                              child: shad.Select<String>(
                                value: cfg.roleModels[roleId] ?? '__default__',
                                onChanged: (v) {
                                  final nextMap = Map<String, String>.from(
                                    cfg.roleModels,
                                  );
                                  if (v == null || v == '__default__') {
                                    nextMap.remove(roleId);
                                  } else {
                                    nextMap[roleId] = v;
                                  }
                                  widget.onConfigChanged(
                                    cfg.copyWith(roleModels: nextMap),
                                  );
                                },
                                itemBuilder: (context, item) => Text(
                                  item == '__default__'
                                      ? '跟随主模型（${cfg.model}）'
                                      : item,
                                  overflow: TextOverflow.ellipsis,
                                ),
                                popup: shad.SelectPopup(
                                  items: shad.SelectItemList(
                                    children: [
                                      shad.SelectItemButton(
                                        value: '__default__',
                                        child: Text('跟随主模型（${cfg.model}）'),
                                      ),
                                      for (final m in models)
                                        shad.SelectItemButton(
                                          value: m,
                                          child: Text(m),
                                        ),
                                    ],
                                  ),
                                ).call,
                              ),
                            ),
                          ],
                        ),
                      ],
                    ],
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }
}

final class _HoverPill extends StatefulWidget {
  const _HoverPill({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  State<_HoverPill> createState() => _HoverPillState();
}

final class _HoverPillState extends State<_HoverPill> {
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
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
          decoration: BoxDecoration(
            color: widget.selected
                ? p.textPrimary
                : (_hovered ? p.surfaceHover : p.surfaceInset),
            borderRadius: CbrRadius.pillAll,
            border: Border.all(
              color: widget.selected
                  ? p.textPrimary
                  : (_hovered ? p.borderStrong : p.borderDefault),
              width: CbrBorder.hairline,
            ),
          ),
          child: Text(
            widget.label,
            style: CbrType.caption.copyWith(
              color: widget.selected ? p.textInverse : p.textPrimary,
            ),
          ),
        ),
      ),
    );
  }
}
