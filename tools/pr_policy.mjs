import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const TITLE_RE = /^(feat|fix|refactor|perf|docs|test|build|ci|chore|revert)(\([a-z0-9_./-]+\))?!?: .+/;
const BRANCH_RE =
  /^(feat|fix|refactor|perf|docs|test|build|ci|chore|revert|hotfix|release)\/[a-z0-9][a-z0-9._/-]*$/;
const ISSUE_RE = /(?:Fixes|Closes|Resolves|Refs)\s+#(\d+)/gi;
const GOVERNANCE_FILES = [
  /^\.github\//,
  /^AGENTS\.md$/,
  /^CONTRIBUTING\.md$/,
  /^CODEOWNERS$/,
  /^docs\/guides\/repository-governance\.md$/,
  /^configs\/roles\.json$/,
  /^tools\//,
  /(?:^|\/)package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /(?:^|\/)Cargo\.(?:toml|lock)$/,
  /^services\/collector\/go\.(?:mod|sum)$/,
  /(?:^|\/)tsconfig[^/]*\.json$/,
  /^(?:biome|knip)\.json$/,
];

function stripComments(body) {
  return body.replace(/<!--[\s\S]*?-->/g, '');
}

function cleanSection(body, heading) {
  const lines = stripComments(body).split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^##\\s+${heading}(?:\\s|$)`, 'i').test(line));
  if (start === -1) return '';
  const content = [];
  for (const line of lines.slice(start + 1)) {
    if (/^##\s+/.test(line)) break;
    content.push(line);
  }
  return content
    .map((line) => line.replace(/^\s*[-*]\s*\[[ xX]\]\s*/, '').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

export function parseIssueNumbers(body) {
  const numbers = [];
  for (const match of stripComments(body).matchAll(ISSUE_RE)) numbers.push(Number(match[1]));
  return [...new Set(numbers)];
}

export function evaluatePrPolicy(pr, context = {}) {
  const errors = [];
  const warnings = [];
  const author = pr.author ?? '';
  const isDependabot = author === 'dependabot[bot]' || author === 'app/dependabot';
  const agentLogins = context.agentLogins ?? [];
  const isAgent = agentLogins.includes(author);
  const labels = new Set(pr.labels ?? []);
  const body = pr.body ?? '';
  const visibleBody = stripComments(body);
  const title = pr.title ?? '';
  const base = pr.base ?? '';
  const head = pr.head ?? '';
  const files = context.files ?? [];
  const issues = context.issues ?? [];

  if (!isDependabot && !TITLE_RE.test(title)) {
    errors.push(
      'PR 标题必须是 type(scope): 摘要，type 取 feat/fix/refactor/perf/docs/test/build/ci/chore/revert。',
    );
  }

  if (!isDependabot && base === 'main' && !/^(release|hotfix)\//.test(head)) {
    errors.push('main 只接收 release/* 或 hotfix/* PR；日常改动请指向 develop。');
  }

  if (!isDependabot && base === 'develop' && head !== 'main' && !BRANCH_RE.test(head)) {
    errors.push('工作分支必须命名为 type/issue-slug，例如 fix/34-cfsi-missing-dim。');
  }

  const issueNumbers = parseIssueNumbers(body);
  const noIssue = /^No-Issue:\s*\S.*/im.test(visibleBody);
  if (!isDependabot && issueNumbers.length === 0 && !noIssue) {
    errors.push('请用 Fixes #123 或 Refs #123 关联 issue；无 issue 的琐碎改动写 No-Issue: 原因。');
  }
  if (isAgent && issueNumbers.length === 0) {
    errors.push('agent PR 必须关联已分配的 issue，不能使用 No-Issue。');
  }

  if (!isDependabot && !cleanSection(body, '验证')) {
    errors.push('请在「## 验证」中填写实际运行的命令、页面或截图证据。');
  }
  const regression = cleanSection(body, '回归证据');
  if (!isDependabot && title.startsWith('fix') && (!regression || /^(n\/a|无|不需要)$/i.test(regression))) {
    errors.push('fix PR 必须在「## 回归证据」中说明修复前失败、修复后通过的测试或复现步骤。');
  }

  if (isAgent) {
    if (!labels.has('agent')) {
      errors.push('agent PR 必须添加 agent 标签。');
    }
    if (issueNumbers.length > 0) {
      const authorizedOverride = labels.has('agent-authorized');
      const assigned = issues.some(
        (issue) =>
          issue.assignees.includes(author) && issue.labels.includes('in-progress') && issue.state === 'open',
      );
      if (!assigned && !authorizedOverride) {
        errors.push(
          `agent 的全部关联 issue 必须可读取，且至少一个处于 open + in-progress 并 assign 给 ${author}；例外需维护者添加 agent-authorized 标签。`,
        );
      }
      if (issues.length === issueNumbers.length && issues.some((issue) => issue.state !== 'open')) {
        warnings.push('关联 issue 中存在已关闭项，请确认 Fixes/Refs 的语义。');
      }
    }

    const touchesGovernance = files.some((file) => GOVERNANCE_FILES.some((pattern) => pattern.test(file)));
    if (touchesGovernance && !labels.has('agent-authorized')) {
      errors.push('agent 修改治理文件或角色权限前，必须获得维护者授权并添加 agent-authorized 标签。');
    }
  }

  if (context.reviewDecision === 'REVIEW_REQUIRED') {
    warnings.push('仍有未解决的评审请求；合并前请完成评审线程。');
  }

  return { errors, warnings, isAgent };
}

async function githubRequest(pathname, token) {
  const api = process.env.GITHUB_API_URL || 'https://api.github.com';
  const response = await fetch(`${api}${pathname}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'cbr-maw-pr-policy',
    },
  });
  if (!response.ok) {
    throw new Error(`GitHub API ${pathname}: ${response.status} ${await response.text()}`);
  }
  return response.json();
}

async function loadContext(pr, issueNumbers) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const repository = process.env.GITHUB_REPOSITORY;
  if (!token || !repository) return { files: [], issues: [] };

  const [files, issues] = await Promise.all([
    (async () => {
      const result = [];
      for (let page = 1; ; page += 1) {
        const batch = await githubRequest(
          `/repos/${repository}/pulls/${pr.number}/files?per_page=100&page=${page}`,
          token,
        );
        result.push(...batch);
        if (batch.length < 100) return result;
      }
    })(),
    Promise.all(
      issueNumbers.map(async (number) => {
        const issue = await githubRequest(`/repos/${repository}/issues/${number}`, token);
        return {
          state: issue.state,
          labels: issue.labels.map((label) => label.name),
          assignees: (issue.assignees ?? []).map((user) => user.login),
        };
      }),
    ),
  ]);
  return {
    files: files.map((file) => file.filename),
    issues,
  };
}

async function run() {
  let pr;
  if (process.env.GITHUB_EVENT_PATH && fs.existsSync(process.env.GITHUB_EVENT_PATH)) {
    const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    if (!event.pull_request) {
      console.log('pr-policy: not a pull request event, skipped.');
      return;
    }
    pr = {
      number: event.pull_request.number,
      title: event.pull_request.title,
      body: event.pull_request.body ?? '',
      author: event.pull_request.user.login,
      base: event.pull_request.base.ref,
      head: event.pull_request.head.ref,
      labels: (event.pull_request.labels ?? []).map((label) => label.name),
    };
  } else if (process.env.PR_TITLE) {
    pr = {
      number: Number(process.env.PR_NUMBER || 0),
      title: process.env.PR_TITLE,
      body: process.env.PR_BODY ?? '',
      author: process.env.PR_AUTHOR ?? '',
      base: process.env.PR_BASE_REF ?? 'develop',
      head: process.env.PR_HEAD_REF ?? 'chore/local',
      labels: (process.env.PR_LABELS ?? '')
        .split(',')
        .map((label) => label.trim())
        .filter(Boolean),
    };
  } else {
    console.log('pr-policy: no pull request context, skipped.');
    return;
  }

  const issueNumbers = parseIssueNumbers(pr.body);
  const agentLogins = (process.env.CBR_AGENT_LOGINS || '')
    .split(',')
    .map((login) => login.trim())
    .filter(Boolean);
  let context = { agentLogins, files: [], issues: [] };
  if (agentLogins.includes(pr.author)) context = { ...context, ...(await loadContext(pr, issueNumbers)) };

  const result = evaluatePrPolicy(pr, context);
  for (const warning of result.warnings) console.warn(`::warning::${warning}`);
  if (result.errors.length > 0) {
    console.error('PR policy check failed:');
    for (const error of result.errors) console.error(`- ${error}`);
    process.exit(1);
  }
  console.log(`PR policy passed${result.isAgent ? ' (agent)' : ''}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  run().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
