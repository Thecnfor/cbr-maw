/// 将内核与采集器的英文技术标识映射为面向金融/商科研究者的中文业务表达。
abstract final class BusinessLabels {
  static const Map<String, String> _sourceNames = {
    'akshare_cgb_10y': '中国 10 年期国债收益率',
    'akshare_cgb_2y': '中国 2 年期国债收益率',
    'akshare_us10y': '美国 10 年期国债收益率',
    'cboe_vix': '美股恐慌指数（VIX）',
    'em_ah_premium': '恒生 AH 股溢价指数',
    'em_csi300': '沪深 300 指数',
    'em_csi500': '中证 500 指数',
    'em_sp500': '标普 500 指数',
    'rss_fed_press': '美联储官方新闻稿',
    'rss_wsj_markets': '华尔街日报市场动态',
    'tencent_csi300': '沪深 300（腾讯行情）',
    'tencent_csi500': '中证 500（腾讯行情）',
    'tencent_sp500': '标普 500（腾讯行情）',
    'northbound_net': '北向资金净流入',
    'cnh_usd': '离岸人民币汇率（USD/CNH）',
    'credit_aa_spread': 'AA 级信用利差',
  };

  static const Map<String, String> _sourceKinds = {
    'numeric': '数值指标',
    'text': '新闻资讯',
    'event': '事件记录',
  };

  static const Map<String, String> _toolNames = {
    'funding_cost': '融资成本与再融资窗口',
    'forecast': '短期风险趋势预测',
    'scenario': '宏观情景压力推演',
    'capital_flow': '跨境资金流动监测',
    'risk_measure': '市场波动与风险测度',
    'systemic_risk': '系统性风险联动评估',
    'dimension_dispersion': '多维压力分化度',
    'capital_linkage': '跨境资本联动性',
    'cfsi_compute': '跨境金融压力指数（CFSI）',
  };

  static const Map<String, String> _roleNames = {
    'financing': '融资方视角',
    'investor': '投资方视角',
    'regulator': '监管方视角',
    'cross_validator': '交叉复核',
    'crossValidator': '交叉复核',
    'coordinator': '主控协调',
  };

  static const Map<String, String> _activityActions = {
    'memory_search': '检索历史研究记忆',
    'role_start': '开始独立研判',
    'role_done': '完成独立研判',
    'evidence_shared': '汇集共享证据',
    'evidence_share': '共享核验依据',
    'peer_review': '交叉复核论据',
    'arbitrate': '综合分歧定调',
    'verification': '执行确定性核验',
    'memory_written': '沉淀至研究记忆',
  };

  static const Map<String, String> _conflictCategories = {
    'preference': '视角偏好分歧',
    'fact': '事实数据分歧',
    'directional': '方向判断分歧',
  };

  static const Map<String, String> _outcomes = {
    'allowed': '已放行',
    'denied': '已拦截',
    'failed': '数据不足',
  };

  static String sourceName(String id) => _sourceNames[id] ?? id;

  static String sourceKind(String kind) => _sourceKinds[kind] ?? kind;

  static String toolName(String tool) => _toolNames[tool] ?? tool;

  static String roleName(String role) => _roleNames[role] ?? role;

  static String activityAction(String action) =>
      _activityActions[action] ?? action;

  static String conflictCategory(String category) =>
      _conflictCategories[category] ?? category;

  static String outcomeLabel(String outcome) => _outcomes[outcome] ?? outcome;

  /// 将包含技术字段或英文报错的摘要清洗为自然中文表达。
  static String sanitizeText(String raw) {
    var s = raw;
    s = s.replaceAll(
      'insufficient aligned scenario observations',
      '当前对齐的历史样本不足，暂无法完成情景推演',
    );
    s = s.replaceAll(
      'insufficient aligned observations for VAR estimation',
      '历史观测样本不足，暂无法完成联动估算',
    );
    s = s.replaceAll('rates.credit.aa_spread', 'AA 级信用利差');
    s = s.replaceAll('market.cn_equity.csi300', '沪深 300 指数');
    s = s.replaceAll('=low', '：低');
    s = s.replaceAll('=medium', '：中');
    s = s.replaceAll('=high', '：高');
    s = s.replaceAll('=critical', '：极高');
    s = s.replaceAll('再融资窗口 closed', '再融资窗口关闭');
    s = s.replaceAll('再融资窗口 open', '再融资窗口开启');
    s = s.replaceAll('可查看诊断信息定位原因。', '');
    return s.trim();
  }

  /// 将 ISO-8601 时间戳格式化为 `YYYY-MM-DD HH:mm:ss`。
  static String formatTimestamp(String iso) {
    if (iso.length >= 19 && iso.contains('T')) {
      return '${iso.substring(0, 10)} ${iso.substring(11, 19)}';
    }
    return iso;
  }
}
