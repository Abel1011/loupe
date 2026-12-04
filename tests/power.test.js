// The Kiro power in power/: manifest and MCP config match the Agent Plugins schemas (copies in
// tests/fixtures, so this runs offline), the skill and steering files exist, INSTRUCTIONS.md only
// points at files that exist, and the copied files are in sync with their sources.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { outOfSync } from '../tools/build-power.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const POWER = path.join(ROOT, 'power');
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const plugin = readJson(path.join(POWER, 'plugin.json'));
const mcp = readJson(path.join(POWER, 'mcp.json'));
const pluginSchema = readJson(path.join(ROOT, 'tests', 'fixtures', 'agent-plugins-plugin.schema.json'));
const mcpSchema = readJson(path.join(ROOT, 'tests', 'fixtures', 'agent-plugins-mcp.schema.json'));

// A small JSON Schema checker for the keywords these two schemas use. It returns a list of errors.
function validate(schema, value, root, where = '$') {
  if (schema.$ref) {
    const target = schema.$ref.slice(2).split('/').reduce((node, key) => node[key], root);
    return validate(target, value, root, where);
  }
  const errors = [];
  const fail = (message) => errors.push(`${where}: ${message}`);
  if ('const' in schema && value !== schema.const) fail(`must equal ${schema.const}`);
  if (schema.enum && !schema.enum.includes(value)) fail(`must be one of ${schema.enum.join(', ')}`);
  if (schema.oneOf) {
    const matching = schema.oneOf.filter((option) => validate(option, value, root, where).length === 0);
    if (matching.length !== 1) fail(`must match exactly one of oneOf (matches ${matching.length})`);
  }
  if (schema.not && validate(schema.not, value, root, where).length === 0) fail('must not match "not"');
  if (schema.type) {
    const actual = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
    if (actual !== schema.type) { fail(`must be ${schema.type}, got ${actual}`); return errors; }
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) fail('too short');
    if (schema.maxLength !== undefined && value.length > schema.maxLength) fail('too long');
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) fail(`must match ${schema.pattern}`);
  }
  if (Array.isArray(value) && schema.items) {
    value.forEach((item, i) => errors.push(...validate(schema.items, item, root, `${where}[${i}]`)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required ?? []) if (!(key in value)) fail(`missing ${key}`);
    for (const [key, item] of Object.entries(value)) {
      if (schema.propertyNames) errors.push(...validate(schema.propertyNames, key, root, `${where}.${key} (name)`));
      const known = schema.properties?.[key];
      if (known) errors.push(...validate(known, item, root, `${where}.${key}`));
      else if (schema.additionalProperties === false) fail(`unexpected property ${key}`);
      else if (typeof schema.additionalProperties === 'object') errors.push(...validate(schema.additionalProperties, item, root, `${where}.${key}`));
    }
  }
  return errors;
}

test('the validator rejects what the schemas forbid', () => {
  assert.ok(validate(pluginSchema, { $schema: pluginSchema.properties.$schema.const, name: 'Not Kebab' }, pluginSchema).length > 0);
  assert.ok(validate(pluginSchema, { $schema: pluginSchema.properties.$schema.const, name: 'ok', extra: 1 }, pluginSchema).length > 0);
  assert.ok(validate(mcpSchema, { $schema: mcpSchema.properties.$schema.const, mcpServers: { a: { type: 'stdio' } } }, mcpSchema).length > 0);
});

test('plugin.json matches the Agent Plugins manifest schema and the power rules', () => {
  assert.deepEqual(validate(pluginSchema, plugin, pluginSchema), []);
  assert.equal(plugin.$schema, 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
  assert.equal(plugin.name, 'loupe');
  assert.match(plugin.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.match(plugin.version, /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/);
  assert.ok(plugin.description.length > 0);
  assert.ok(plugin.author.name.length > 0);
  assert.ok(plugin.keywords.length > 0);
});

test('mcp.json matches the schema and starts the power\'s launcher, which runs the repo\'s server', () => {
  assert.deepEqual(validate(mcpSchema, mcp, mcpSchema), []);
  assert.equal(mcp.$schema, 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json');
  const server = mcp.mcpServers['loupe-sim'];
  assert.equal(server.type, 'stdio');
  assert.equal(server.command, 'node');
  // Kiro installs the power as a copy, so it starts a launcher from the power's own folder...
  assert.deepEqual(server.args, ['${PLUGIN_ROOT}/bin/loupe-sim.mjs']);
  assert.ok(existsSync(path.join(POWER, 'bin', 'loupe-sim.mjs')), 'power/bin/loupe-sim.mjs exists');
  // ...and the launcher runs the same server as the repo's own Kiro settings.
  const local = readJson(path.join(ROOT, '.kiro', 'settings', 'mcp.json')).mcpServers['loupe-sim'];
  assert.ok(existsSync(path.join(ROOT, local.args[0])), `${local.args[0]} exists`);
  assert.match(readFileSync(path.join(POWER, 'bin', 'loupe-sim.mjs'), 'utf8'), /tools', 'loupe-sim-mcp\.mjs'/);
});

test('the skill has name and description front matter', () => {
  const text = readFileSync(path.join(POWER, 'skills', 'build-loupe-app', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(front, 'front matter');
  assert.match(front[1], /^name: build-loupe-app$/m);
  assert.match(front[1], /^description: .+/m);
  assert.ok(existsSync(path.join(POWER, 'skills', 'build-loupe-app', 'references', 'loupe-app-builder.agent.md')));
});

test('INSTRUCTIONS.md exists and every file it names exists and is not empty', () => {
  const dir = path.join(POWER, 'dev.kiro');
  const text = readFileSync(path.join(dir, 'INSTRUCTIONS.md'), 'utf8');
  assert.ok(text.trim().length > 0);
  for (const name of ['loupe-basics', 'apps', 'features', 'tests']) {
    assert.ok(statSync(path.join(dir, 'steering', `${name}.md`)).size > 0, `${name}.md is not empty`);
  }
  const named = [...text.matchAll(/`((?:steering|skills)\/[^`\s]+\.md)`/g)].map((m) => m[1]);
  assert.ok(named.length >= 4);
  for (const rel of named) {
    const target = rel.startsWith('steering/') ? path.join(dir, rel) : path.join(POWER, rel);
    assert.ok(existsSync(target), `${rel} exists`);
  }
});

test('copied files are in sync with their sources (node tools/build-power.mjs)', () => {
  assert.deepEqual(outOfSync(), []);
});
