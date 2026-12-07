import fs from 'node:fs';
import path from 'node:path';
import { FileSecretStore, type SecretStore } from '@cbr-maw/core';
import { safeStorage } from 'electron';

/**
 * Electron OS 原生加密存储（Windows DPAPI / macOS Keychain / Linux libsecret）。
 * 若系统密钥环不可用，则诚实回退到 FileSecretStore。
 */
export class SafeStorageSecretStore implements SecretStore {
  private readonly encPath: string;
  private readonly fallback: FileSecretStore;

  constructor(dataHome: string) {
    this.encPath = path.join(dataHome, 'secrets', 'desktop.enc.json');
    this.fallback = new FileSecretStore(dataHome);
  }

  /**
   * 使用异步 `isEncryptionAvailable`；无异步方法时回退到同步实现。
   */
  private async encryptionAvailable(): Promise<boolean> {
    try {
      if (typeof safeStorage.isAsyncEncryptionAvailable === 'function') {
        return await safeStorage.isAsyncEncryptionAvailable();
      }
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  private readMap(): Record<string, string> {
    try {
      if (!fs.existsSync(this.encPath)) return {};
      return JSON.parse(fs.readFileSync(this.encPath, 'utf8')) as Record<string, string>;
    } catch {
      return {};
    }
  }

  async get(key: string): Promise<string | null> {
    const envVal = process.env[key]?.trim();
    if (envVal) return envVal;
    if (!(await this.encryptionAvailable())) return this.fallback.get(key);
    const map = this.readMap();
    const b64 = map[key];
    if (!b64) return this.fallback.get(key);
    try {
      // shouldReEncrypt 只在系统密钥环轮换后才为真；这里不写回，等轮换成为现实需求再补。
      const { result } = await safeStorage.decryptStringAsync(Buffer.from(b64, 'base64'));
      return result;
    } catch {
      return null;
    }
  }

  async set(key: string, value: string): Promise<void> {
    if (!(await this.encryptionAvailable())) {
      await this.fallback.set(key, value);
      return;
    }
    fs.mkdirSync(path.dirname(this.encPath), { recursive: true });
    const map = this.readMap();
    const encrypted = await safeStorage.encryptStringAsync(value.trim());
    map[key] = encrypted.toString('base64');
    fs.writeFileSync(this.encPath, `${JSON.stringify(map, null, 2)}\n`, { mode: 0o600 });
  }

  async delete(key: string): Promise<void> {
    const map = this.readMap();
    delete map[key];
    if (fs.existsSync(this.encPath)) {
      fs.writeFileSync(this.encPath, `${JSON.stringify(map, null, 2)}\n`, { mode: 0o600 });
    }
    await this.fallback.delete(key);
  }
}
