import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function updatePackageJson(source, version) {
  const pkg = JSON.parse(source);
  if (pkg.version === version) return source;
  pkg.version = version;
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

export function updateCargoToml(source, version) {
  if (!/^version = "[^"]+"/m.test(source)) throw new Error('Cargo.toml: package version not found');
  return source.replace(/^version = "[^"]+"/m, `version = "${version}"`);
}

export function updateCargoLock(source, version) {
  const blockRe = /(\[\[package\]\]\nname = "cbr-kernel"\nversion = ")[^"]+(")/;
  if (!blockRe.test(source)) throw new Error('Cargo.lock: cbr-kernel package block not found');
  return source.replace(blockRe, `$1${version}$2`);
}

export function updateReadmeBadge(source, version) {
  const encoded = version.replaceAll('-', '--');
  if (!/badge\/version-[^"?]+-09090B/.test(source)) throw new Error('README: version badge not found');
  if (!/alt="Version [^"]*"/.test(source)) throw new Error('README: version badge alt not found');
  return source
    .replace(/badge\/version-[^"?]+-09090B/, `badge/version-${encoded}-09090B`)
    .replace(/alt="Version [^"]*"/, `alt="Version ${version}"`);
}

function packageFiles() {
  const files = ['package.json'];
  for (const group of ['apps', 'packages']) {
    const groupDir = path.join(ROOT, group);
    for (const entry of fs.readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = path.join(group, entry.name, 'package.json');
      if (fs.existsSync(path.join(ROOT, file))) files.push(file);
    }
  }
  return files;
}

function collectTargets() {
  return [
    ...packageFiles().map((file) => ({
      file,
      update: updatePackageJson,
    })),
    { file: 'services/kernel/Cargo.toml', update: updateCargoToml },
    { file: 'services/kernel/Cargo.lock', update: updateCargoLock },
    { file: 'README.md', update: updateReadmeBadge },
  ];
}

function run() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  const requested = args.find((arg) => !arg.startsWith('-'));
  if (checkOnly && requested) {
    console.error('version:check does not accept a version argument');
    process.exit(2);
  }
  if (requested && !SEMVER_RE.test(requested)) {
    console.error(`Invalid semantic version: ${requested}`);
    process.exit(2);
  }

  const versionFile = path.join(ROOT, 'VERSION');
  if (requested) fs.writeFileSync(versionFile, `${requested}\n`);
  const version = fs.readFileSync(versionFile, 'utf8').trim();
  if (!SEMVER_RE.test(version)) {
    console.error(`Invalid VERSION: ${version}`);
    process.exit(2);
  }

  const stale = [];
  for (const target of collectTargets()) {
    const absolute = path.join(ROOT, target.file);
    const before = fs.readFileSync(absolute, 'utf8');
    const after = target.update(before, version);
    if (before === after) continue;
    if (checkOnly) {
      stale.push(target.file);
    } else {
      fs.writeFileSync(absolute, after);
      console.log(`updated ${target.file}`);
    }
  }

  if (stale.length > 0) {
    console.error(`Version mismatch for ${version}:`);
    for (const file of stale) console.error(`- ${file}`);
    console.error('Run pnpm version:sync and commit the changes.');
    process.exit(1);
  }
  console.log(`Product version ${version} is consistent.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  run();
}
