import 'dart:async';

import 'package:json_rpc_2/json_rpc_2.dart' as rpc2;
import 'package:stream_channel/stream_channel.dart';

import 'sidecar_transport.dart';

/// 基于官方 `package:json_rpc_2` 的 NDJSON 协议通道适配（docs/12 P1-4）。
///
/// 复用 `json_rpc_2.Client` 处理 JSON-RPC 2.0 帧编解码与并发请求匹配，
/// 底层仍对接 [SidecarTransport] 的 stdio 行流。
final class JsonRpc2SidecarChannel {
  /// 绑定已启动的 [transport]。
  JsonRpc2SidecarChannel(this.transport) {
    final controller = StreamChannelController<String>(sync: true);
    _lineSub = transport.lines.listen(
      controller.local.sink.add,
      onError: controller.local.sink.addError,
      onDone: controller.local.sink.close,
    );
    _outSub = controller.local.stream.listen(transport.sendLine);
    client = rpc2.Client(controller.foreign);
    unawaited(client.listen());
  }

  /// 底层传输。
  final SidecarTransport transport;

  /// 官方 `json_rpc_2` 客户端。
  late final rpc2.Client client;

  StreamSubscription<String>? _lineSub;
  StreamSubscription<String>? _outSub;

  /// 发送 JSON-RPC 2.0 请求。
  Future<Object?> sendRequest(String method, [Object? parameters]) =>
      client.sendRequest(method, parameters);

  /// 关闭通道。
  Future<void> close() async {
    await client.close();
    await _lineSub?.cancel();
    await _outSub?.cancel();
  }
}
