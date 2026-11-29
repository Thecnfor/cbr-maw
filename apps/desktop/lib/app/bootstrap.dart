import 'dart:io';

import '../agents/gate/permission_gate.dart';
import '../agents/gate/tool_invoker.dart';
import '../core/app_config.dart';
import '../core/app_log.dart';
import '../core/clock.dart';
import '../core/errors.dart';
import '../core/paths.dart';
import '../core/secret_store.dart';
import '../data/sidecar/sidecar_supervisor.dart';
import '../data/sidecar/stdio_transport.dart';
import '../data/workspace_repository.dart';
import 'inbox_log.dart';

/// 密钥槽位。
enum SecretSlot {
  /// 主模型（DeepSeek，OpenAI 兼容）。
  deepseek('deepseek', '主模型密钥', '用于生成研判结论与草稿'),

  /// JEV 裁判（TypeSafe System One）。
  jev('jev', '裁判密钥', '用于准入判断、语义核验与冲突分类');

  const SecretSlot(this.key, this.label, this.purpose);

  final String key;
  final String label;
  final String purpose;
}

/// 纯基础设施服务容器（无 ChangeNotifier / 无 UI 状态，由 Riverpod 3 注入）。
final class DesktopServices {
  DesktopServices({
    required this.paths,
    required this.config,
    required this.secrets,
    required this.log,
    required this.supervisor,
    required this.collector,
    required this.repository,
    required this.gate,
    required this.inboxLog,
  });

  final AppPaths paths;
  final AppConfig config;
  final SecretStore secrets;
  final AppLog log;
  final SidecarSupervisor supervisor;
  final SidecarSupervisor collector;
  final WorkspaceRepository repository;
  final PermissionGate gate;
  final InboxLog inboxLog;

  static Future<DesktopServices> bootstrap(List<String> args) async {
    final paths = AppPaths.resolve(args);
    final log = AppLog();
    AppConfig config;
    try {
      await paths.ensureWritableDirs();
      config = await AppConfig.load(
        resourceConfigDir: paths.resourceConfigDir,
        userConfigDir: paths.userConfigDir,
      );
    } on AppError catch (e) {
      log.error('配置加载失败', error: e);
      config = AppConfig.defaults;
    }
    final secrets = await openSecretStore(paths.secretsDir);
    final supervisor = SidecarSupervisor(
      transportFactory: () => StdioSidecarTransport(
        executable: _sidecarExecutable('kernel'),
        arguments: [
          '--workspace',
          paths.workspacePath,
          '--data-home',
          paths.dataHome,
          '--resource-home',
          paths.resourceHome,
          '--log-level',
          'info',
        ],
      ),
      clientVersion: '0.1.0',
      contractVersion: '1.0.0',
      workspace: paths.workspacePath,
      dataHome: paths.dataHome,
      resourceHome: paths.resourceHome,
    );
    final collector = SidecarSupervisor(
      transportFactory: () => StdioSidecarTransport(
        executable: _sidecarExecutable('collector'),
        arguments: [
          '--workspace',
          paths.workspacePath,
          '--data-home',
          paths.dataHome,
          '--resource-home',
          paths.resourceHome,
          '--log-level',
          'info',
        ],
      ),
      clientVersion: '0.1.0',
      contractVersion: '1.0.0',
      workspace: paths.workspacePath,
      dataHome: paths.dataHome,
      resourceHome: paths.resourceHome,
    );
    final repository = WorkspaceRepository(
      supervisor: supervisor,
      log: log,
      collector: collector,
    );
    return DesktopServices(
      paths: paths,
      config: config,
      secrets: secrets,
      log: log,
      supervisor: supervisor,
      collector: collector,
      repository: repository,
      gate: PermissionGate(now: Clock.asOfNow),
      inboxLog: InboxLog(),
    );
  }

  GatedToolInvoker createInvoker({
    required void Function(AuditEvent event) auditSink,
  }) => GatedToolInvoker(client: supervisor, gate: gate, auditSink: auditSink);

  Future<void> shutdown() async {
    await supervisor.shutdown();
    await collector.shutdown();
  }

  /// 调试期可用的 sidecar 路径覆盖（与集成测试同名变量）。
  ///
  /// `flutter run` 每次重建都会清空 bundle 目录，把二进制放在 bundle 旁会被
  /// 反复抹掉；开发时改用环境变量指向 `build/bin` 与 `target/debug`。
  static const _sidecarEnv = {
    'kernel': 'CBR_KERNEL_BIN',
    'collector': 'CBR_COLLECTOR_BIN',
  };

  static String _sidecarExecutable(String name) {
    final override = Platform.environment[_sidecarEnv[name]];
    if (override != null && override.isNotEmpty) {
      return override;
    }
    final ext = Platform.isWindows ? '.exe' : '';
    final exeDir = File(Platform.resolvedExecutable).parent.path;
    return '$exeDir${Platform.pathSeparator}$name$ext';
  }
}
