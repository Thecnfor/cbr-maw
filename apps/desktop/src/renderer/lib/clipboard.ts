import { desktopBridge } from './desktop';

/**
 * 统一复制入口。
 *
 * 打包版由 `cbr-app://` 提供页面，且主进程拒绝全部 Web 权限，
 * `navigator.clipboard.writeText` 会被权限门拦下。桌面宿主存在时走
 * preload 暴露的主进程剪贴板；纯 Web / dev 再回退浏览器能力。
 */
export async function copyText(text: string): Promise<boolean> {
  const bridge = desktopBridge();
  if (bridge?.copyText) {
    try {
      return await bridge.copyText(text);
    } catch {
      // 主进程剪贴板不可用时继续尝试浏览器能力。
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return legacyCopy(text);
  }
}

/** 无剪贴板权限时的兜底：临时 textarea + execCommand。 */
function legacyCopy(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  textarea.remove();
  return copied;
}
