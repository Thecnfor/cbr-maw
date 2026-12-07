/**
 * oRPC 的 MessagePort/HTTP JSON 编码默认不识别 Uint8Array，字节会退化成
 * 以数字为键的普通对象。上传接口在客户端与服务端共同注册此编码器。
 *
 * type 必须避开内置的 0–7；base64 分块转换避免大文件展开成数字数组或
 * 一次性拼接超长二进制字符串。
 */
const RPC_UINT8_ARRAY_TYPE = 20;
const CHUNK_SIZE = 0x8000;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + CHUNK_SIZE));
  }
  return btoa(binary);
}

function base64ToBytes(serialized: unknown): Uint8Array {
  if (typeof serialized !== 'string') {
    throw new TypeError('Invalid RPC Uint8Array data: expected a base64 string.');
  }
  const binary = atob(serialized);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export const uint8ArrayRpcSerializer = {
  type: RPC_UINT8_ARRAY_TYPE,
  condition(data: unknown): data is Uint8Array {
    return data instanceof Uint8Array;
  },
  serialize(data: Uint8Array): string {
    return bytesToBase64(data);
  },
  deserialize(serialized: unknown): Uint8Array {
    return base64ToBytes(serialized);
  },
};
