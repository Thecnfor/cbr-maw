import { describe, expect, it } from 'vitest';
import { TOOL_NAMES, AblationFlagsSchema, RoleIdSchema } from './index.js';
import { uint8ArrayRpcSerializer } from './rpc.js';

describe('contracts', () => {
  it('exposes all 9 deterministic tools', () => {
    expect(TOOL_NAMES).toHaveLength(9);
    expect(TOOL_NAMES).toContain('dimension_dispersion');
    expect(TOOL_NAMES).toContain('capital_linkage');
  });

  it('supports both institution and financing alias', () => {
    expect(RoleIdSchema.parse('institution')).toBe('institution');
    expect(RoleIdSchema.parse('financing')).toBe('financing');
  });

  it('parses default AblationFlags', () => {
    const flags = AblationFlagsSchema.parse({});
    expect(flags.mode).toBe('collaborative');
    expect(flags.lock_models).toBe(true);
  });

  it('round-trips binary RPC payloads without object-key corruption', () => {
    const bytes = Uint8Array.from({ length: 100_000 }, (_, index) => index % 256);
    const serialized = uint8ArrayRpcSerializer.serialize(bytes);
    const decoded = uint8ArrayRpcSerializer.deserialize(serialized);
    expect(decoded).toBeInstanceOf(Uint8Array);
    expect(decoded).toEqual(bytes);
    expect(uint8ArrayRpcSerializer.deserialize(uint8ArrayRpcSerializer.serialize(new Uint8Array()))).toEqual(
      new Uint8Array(),
    );
  });
});
