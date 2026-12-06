import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HARD_MAX_LINES = 600;
const WARN_LINES = 400;

const IGNORE_DIRS = new Set(['node_modules', '.git', 'dist', 'out', 'build', 'target', '.local-workspace']);
// 折叠交互只允许用设计系统 <Collapse>；以下文件是布局面板或长文截断，不是内容折叠。
const COLLAPSE_GATE_ALLOWLIST = new Set([
  'apps/desktop/src/renderer/components/AgentPill.tsx',
  'apps/desktop/src/renderer/components/PersonalSpace.tsx',
  'apps/desktop/src/renderer/features/ai/AssistantContent.tsx',
  'apps/desktop/src/renderer/features/investigation/InvestigationView.tsx',
]);
const COLLAPSE_IMPORT_RE =
  /import\s*\{[\s\S]*?\bCollapse\b[\s\S]*?\}\s*from\s*['"]@cbr-maw\/design-system['"]/;
const RAW_ENV_ALLOWLIST = new Set([
  'packages/core/src/config/env.ts',
  'apps/desktop/src/main/secure-store.ts',
  'apps/desktop/src/main/bridge.ts',
]);

const violations = [];
const warnings = [];

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    if (
      !/\.(ts|tsx)$/.test(entry.name) ||
      /\.(test|spec)\.(ts|tsx)$/.test(entry.name) ||
      entry.name.endsWith('.d.ts')
    ) {
      continue;
    }
    const rel = path.relative(ROOT, full).replace(/\\/g, '/');
    const content = fs.readFileSync(full, 'utf8');
    const codeOnly = stripComments(content);
    const lines = content.split('\n').length;

    if (lines > HARD_MAX_LINES) {
      violations.push(`${rel}: ${lines} lines (hard limit ${HARD_MAX_LINES})`);
    } else if (lines > WARN_LINES) {
      warnings.push(`${rel}: ${lines} lines (soft warn > ${WARN_LINES})`);
    }

    if (!RAW_ENV_ALLOWLIST.has(rel) && /\b(process\.env|import\.meta\.env)\b/.test(codeOnly)) {
      violations.push(`${rel}: raw process.env / import.meta.env forbidden (use @cbr-maw/core getCbrEnv)`);
    }

    // Renderer-specific architectural gates
    if (rel.startsWith('apps/desktop/src/renderer/')) {
      if (/\bfetch\s*\(/.test(content)) {
        violations.push(`${rel}: raw fetch() forbidden in renderer (use oRPC client)`);
      }
      if (/from\s+['"]radix-ui['"]/.test(content)) {
        violations.push(`${rel}: direct radix-ui import forbidden (use @cbr-maw/design-system)`);
      }
      if (/\.animate\s*\(/.test(content)) {
        violations.push(`${rel}: raw element.animate() forbidden (use motion or gsap)`);
      }
      if (/\blocalStorage\b/.test(content) && !rel.endsWith('store/persist.ts')) {
        violations.push(`${rel}: direct localStorage forbidden (use zustand persist)`);
      }
      if (/[\s'"`]h-screen\b/.test(codeOnly)) {
        violations.push(`${rel}: h-screen forbidden in renderer (use h-dvh or h-full)`);
      }
      // 原生 <select> 不受设计系统控制、展开无动效，统一用 <Select>。
      if (/<select[\s>]/.test(codeOnly)) {
        violations.push(`${rel}: native <select> forbidden (use design-system <Select>)`);
      }
      if (!COLLAPSE_GATE_ALLOWLIST.has(rel)) {
        // 任何可展开区域都必须走设计系统 <Collapse>，不允许自带 grid 行轨道实现。
        if (/grid-rows-\[[^\]]*\b(?:0fr|1fr)\b/.test(codeOnly)) {
          violations.push(`${rel}: manual grid-rows collapse forbidden (use <Collapse>)`);
        }
        if (/\baria-expanded\b/.test(codeOnly) && !COLLAPSE_IMPORT_RE.test(content)) {
          violations.push(`${rel}: aria-expanded without <Collapse> from design-system`);
        }
      }
    }

    // Container-query gate inside business feature panels & A2UI cards
    if (
      rel.startsWith('apps/desktop/src/renderer/features/') ||
      rel.startsWith('packages/design-system/src/a2ui/')
    ) {
      if (/[\s'"`](?:sm|md|lg|xl|2xl):[a-zA-Z0-9-[!]/.test(codeOnly)) {
        violations.push(
          `${rel}: viewport breakpoint (sm:/md:/lg:/xl:/2xl:) forbidden inside feature/a2ui; use @container (@sm:/@md:/@lg:/@xl:/@2xl:/@3xl:/@4xl:)`,
        );
      }
    }
  }
}

walk(path.join(ROOT, 'apps'));
walk(path.join(ROOT, 'packages'));

for (const w of warnings) console.warn(`[arch:warn] ${w}`);
if (violations.length > 0) {
  console.error('[arch:check] FAILED:');
  for (const v of violations) console.error(`  - ${v}`);
  process.exit(1);
}
console.log(`arch:check passed (${warnings.length} soft warnings)`);
