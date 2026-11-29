import 'dart:io';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:path/path.dart' as p;

/// 密钥存储（docs/02 F1-2、F10-2；docs/12 P0-1）。
///
/// 界面永不回显明文，只显示 [maskSecret] 的结果。
/// 默认优先使用 OS 原生加密存储（`flutter_secure_storage`：Windows DPAPI /
/// macOS Keychain / Linux libsecret）；在无桌面密钥环的受限环境显式降级为
/// [FileSecretStore] 并通过 [osEncrypted] = false 让 UI 明示。
abstract interface class SecretStore {
  /// 读取明文；不存在返回 null。
  Future<String?> read(String key);

  /// 写入（覆盖）。
  Future<void> write(String key, String value);

  /// 删除。
  Future<void> delete(String key);

  /// 是否使用系统级加密（决定 UI 是否需要提示降级）。
  bool get osEncrypted;
}

/// 打开密钥存储（优先 OS 原生安全存储，不可用时显式降级为受限文件）。
Future<SecretStore> openSecretStore(
  String secretsDir, {
  bool preferOsSecureStorage = true,
  FlutterSecureStorage? secureStorage,
}) async {
  await Directory(secretsDir).create(recursive: true);
  if (preferOsSecureStorage) {
    final osStore = SecureStorageSecretStore(storage: secureStorage);
    if (await osStore.probe()) {
      return osStore;
    }
  }
  return FileSecretStore(secretsDir);
}

/// 脱敏显示：`sk-1234567890abcd` → `sk-****abcd`。
String maskSecret(String value) {
  if (value.isEmpty) {
    return '';
  }
  final tail = value.length <= 4 ? '' : value.substring(value.length - 4);
  final prefix = value.startsWith('sk-') ? 'sk-' : '';
  return '$prefix****$tail';
}

/// OS 原生加密密钥存储（Windows DPAPI / macOS Keychain / Linux libsecret）。
final class SecureStorageSecretStore implements SecretStore {
  /// 创建 OS 原生密钥存储。
  SecureStorageSecretStore({
    FlutterSecureStorage? storage,
    this.keyPrefix = 'cbr_maw.',
  }) : _storage = storage ?? const FlutterSecureStorage();

  final FlutterSecureStorage _storage;

  /// 键前缀，避免同机其他应用冲突。
  final String keyPrefix;

  @override
  bool get osEncrypted => true;

  /// 探测当前运行环境是否可用 OS 密钥环（无桌面密钥环或测试环境返回 false）。
  Future<bool> probe() async {
    try {
      await _storage.containsKey(key: '${keyPrefix}__probe__');
      return true;
    } on Object {
      return false;
    }
  }

  @override
  Future<String?> read(String key) => _storage.read(key: '$keyPrefix$key');

  @override
  Future<void> write(String key, String value) =>
      _storage.write(key: '$keyPrefix$key', value: value);

  @override
  Future<void> delete(String key) => _storage.delete(key: '$keyPrefix$key');
}

/// 受限权限文件存储（OS 原生加密不可用时的显式降级）。
final class FileSecretStore implements SecretStore {
  /// [dir] 为密钥目录。
  FileSecretStore(this.dir);

  /// 密钥目录。
  final String dir;

  @override
  bool get osEncrypted => false;

  File _file(String key) => File(p.join(dir, '$key.secret'));

  @override
  Future<String?> read(String key) async {
    final file = _file(key);
    if (!await file.exists()) {
      return null;
    }
    return file.readAsString();
  }

  @override
  Future<void> write(String key, String value) async {
    final file = _file(key);
    await file.writeAsString(value, flush: true);
    if (!Platform.isWindows) {
      // 0600：仅当前用户可读写。
      await Process.run('chmod', ['600', file.path]);
    }
  }

  @override
  Future<void> delete(String key) async {
    final file = _file(key);
    if (await file.exists()) {
      await file.delete();
    }
  }
}
