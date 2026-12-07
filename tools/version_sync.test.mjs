import assert from 'node:assert/strict';
import test from 'node:test';
import { updateCargoLock, updateCargoToml, updatePackageJson, updateReadmeBadge } from './version_sync.mjs';

test('package version updates without changing other fields', () => {
  const source = '{\n  "name": "x",\n  "version": "1.0.0"\n}\n';
  const result = updatePackageJson(source, '1.1.0-beta.1');
  assert.match(result, /"version": "1\.1\.0-beta\.1"/);
  assert.match(result, /"name": "x"/);
  assert.equal(updatePackageJson(result, '1.1.0-beta.1'), result);
});

test('Cargo package version updates only the package stanza version', () => {
  const source = '[package]\nname = "cbr-kernel"\nversion = "1.0.0"\n\n[dependencies]\nserde = "1"\n';
  const result = updateCargoToml(source, '1.1.0');
  assert.match(result, /name = "cbr-kernel"\nversion = "1\.1\.0"/);
  assert.match(result, /serde = "1"/);
});

test('Cargo.lock updates the root kernel package', () => {
  const source = '[[package]]\nname = "cbr-kernel"\nversion = "1.0.0"\ndependencies = [\n "serde",\n]\n';
  const result = updateCargoLock(source, '1.1.0-alpha.2');
  assert.match(result, /name = "cbr-kernel"\nversion = "1\.1\.0-alpha\.2"/);
});

test('README badge escapes prerelease hyphens', () => {
  const source =
    '<a href="./VERSION"><img src="https://img.shields.io/badge/version-1.0.0-09090B?style=flat-square" alt="Version 1.0.0"></a>';
  const result = updateReadmeBadge(source, '1.1.0-alpha.1');
  assert.match(result, /version-1\.1\.0--alpha\.1-09090B/);
  assert.match(result, /alt="Version 1\.1\.0-alpha\.1"/);
});
