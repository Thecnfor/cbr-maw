import fs from 'node:fs';
import path from 'node:path';

/** 将随应用分发的模型链接到 DuckDB 工作区记忆目录，并修复旧安装留下的失效链接。 */
export function ensureWorkspaceModelLink(repoRoot: string, workspace: string): void {
  const source = path.join(repoRoot, 'data', 'models', 'bge-small-zh-v1.5');
  const link = path.join(`${workspace}.memory`, 'models', 'bge-small-zh-v1.5');
  if (!fs.existsSync(source)) return;

  fs.mkdirSync(path.dirname(link), { recursive: true });

  // 快速路径：link 存在且目标正确，直接跳过。
  // 注意：Windows 上 dangling junction 会导致 realpathSync 抛 ENOENT，
  // lstatSync 也不可靠——它会跟随到不存在的目标后再抛。
  // 因此只在这里依赖 realpathSync 做"link 完好"的正例判断。
  try {
    const linkReal = fs.realpathSync(link);
    const sourceReal = fs.realpathSync(source);
    if (linkReal === sourceReal) return;
  } catch {
    // realpathSync 抛错 = link 不存在或 dangling，都需要重建
  }

  // 到这里：link 不存在，或存在但指向错误，或是 dangling junction。
  // rmSync({ recursive: true, force: true }) 能统一处理这三种情况，
  // 包括 Windows dangling junction（ReparsePoint 存在但目标已不存在）。
  fs.rmSync(link, { recursive: true, force: true });

  // 重新创建。Windows 普通用户通常没有符号链接权限，用 junction。
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  try {
    fs.symlinkSync(source, link, linkType);
  } catch (err) {
    throw new Error(
      `本地语义模型无法链接到工作区：${link}。${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
