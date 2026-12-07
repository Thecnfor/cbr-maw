import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluatePrPolicy, parseIssueNumbers } from './pr_policy.mjs';

const body = (extra = '') => `## 验证\n\n- pnpm test\n\n${extra}`;
const basePr = {
  number: 1,
  title: 'fix(kernel): reject empty quantile input',
  body: body('## 回归证据\n\n修复前测试返回 0，修复后抛出 E_DATA_MISSING。'),
  author: 'contributor',
  base: 'develop',
  head: 'fix/34-empty-quantile',
  labels: [],
};

test('accepts a conventional fix with issue and regression evidence', () => {
  const pr = { ...basePr, body: `Fixes #34\n\n${basePr.body}` };
  const result = evaluatePrPolicy(pr);
  assert.deepEqual(result.errors, []);
});

test('parses unique issue references and ignores template comments', () => {
  assert.deepEqual(parseIssueNumbers('Fixes #34\nRefs #35\ncloses #34'), [34, 35]);
  assert.deepEqual(parseIssueNumbers('<!-- 使用 Fixes #123；无 issue 写 No-Issue: 原因 -->'), []);
});

test('commented No-Issue example does not exempt an empty PR body', () => {
  const result = evaluatePrPolicy({
    ...basePr,
    body: '<!-- Fixes #123\nNo-Issue: 原因 -->\n## 验证\n\n- pnpm test',
  });
  assert.match(result.errors.join('\n'), /关联 issue/);
});

test('N/A is not regression evidence for a fix', () => {
  const result = evaluatePrPolicy({
    ...basePr,
    body: `Fixes #34\n\n## 验证\n\npnpm test\n\n## 回归证据\n\nN/A`,
  });
  assert.match(result.errors.join('\n'), /回归证据/);
});

test('requires issue linkage unless No-Issue reason is present', () => {
  const result = evaluatePrPolicy(basePr);
  assert.match(result.errors.join('\n'), /关联 issue/);
  const exempt = evaluatePrPolicy({ ...basePr, body: `No-Issue: typo\n\n${basePr.body}` });
  assert.doesNotMatch(exempt.errors.join('\n'), /关联 issue/);
});

test('requires verification and fix regression sections', () => {
  const result = evaluatePrPolicy({ ...basePr, body: 'Fixes #34' });
  assert.match(result.errors.join('\n'), /## 验证/);
  assert.match(result.errors.join('\n'), /## 回归证据/);
});

test('restricts main source branches', () => {
  const result = evaluatePrPolicy({
    ...basePr,
    base: 'main',
    head: 'fix/34-empty-quantile',
    body: `Fixes #34\n\n${basePr.body}`,
  });
  assert.match(result.errors.join('\n'), /main 只接收/);
  const release = evaluatePrPolicy({
    ...basePr,
    head: 'release/1.1',
    body: `Fixes #34\n\n${basePr.body}`,
  });
  assert.doesNotMatch(release.errors.join('\n'), /main 只接收/);
});

test('validates branch names and titles', () => {
  const result = evaluatePrPolicy({
    ...basePr,
    title: 'update stuff',
    head: 'random-branch',
    body: `Fixes #34\n\n${basePr.body}`,
  });
  assert.match(result.errors.join('\n'), /PR 标题/);
  assert.match(result.errors.join('\n'), /分支必须命名/);
});

test('dependabot is exempt from title, issue, branch and evidence rules', () => {
  const result = evaluatePrPolicy({
    ...basePr,
    title: 'Bump x from 1 to 2',
    author: 'dependabot[bot]',
    head: 'dependabot/npm/x-2',
    body: 'dependency update',
  });
  assert.deepEqual(result.errors, []);
});

test('agent needs an assigned in-progress issue', () => {
  const pr = {
    ...basePr,
    author: 'cbr-agent',
    labels: ['agent'],
    body: `Fixes #34\n\n${basePr.body}`,
  };
  const denied = evaluatePrPolicy(pr, { agentLogins: ['cbr-agent'], issues: [] });
  assert.match(denied.errors.join('\n'), /assign/);
  const allowed = evaluatePrPolicy(pr, {
    agentLogins: ['cbr-agent'],
    issues: [{ state: 'open', labels: ['in-progress'], assignees: ['cbr-agent'] }],
  });
  assert.deepEqual(allowed.errors, []);
});

test('agent cannot use No-Issue or edit governance without authorization', () => {
  const pr = {
    ...basePr,
    author: 'cbr-agent',
    labels: ['agent'],
    body: `No-Issue: local task\n\n${basePr.body}`,
  };
  const result = evaluatePrPolicy(pr, {
    agentLogins: ['cbr-agent'],
    files: ['.github/workflows/ci.yml'],
  });
  assert.match(result.errors.join('\n'), /不能使用 No-Issue/);
  assert.match(result.errors.join('\n'), /治理文件/);
});
