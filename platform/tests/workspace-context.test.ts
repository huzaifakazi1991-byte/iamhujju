import { describe, expect, it } from 'vitest';
import {
  buildContextBlock,
  withContext,
  MAX_MEMORIES_INJECTED,
  MAX_INSTRUCTION_CHARS,
} from '@/lib/context';
import { PLATFORM_SYSTEM_PROMPT } from '@/lib/gateway/system';

describe('buildContextBlock', () => {
  it('returns an empty string with no workspace and no memories', () => {
    expect(buildContextBlock(null, [])).toBe('');
  });

  it('injects workspace name and instructions', () => {
    const block = buildContextBlock(
      { name: 'SEO project', instructions: 'Always answer in Hinglish.' },
      [],
    );
    expect(block).toContain('"SEO project"');
    expect(block).toContain('Always answer in Hinglish.');
  });

  it('injects numbered memories', () => {
    const block = buildContextBlock(null, ['User runs a bakery in Pune', 'Prefers TypeScript']);
    expect(block).toContain('1. User runs a bakery in Pune');
    expect(block).toContain('2. Prefers TypeScript');
    expect(block).toContain('PERSISTENT MEMORY');
  });

  it('caps memories at the injection limit', () => {
    const memories = Array.from({ length: 40 }, (_, i) => `fact ${i}`);
    const block = buildContextBlock(null, memories);
    expect(block).toContain(`fact ${MAX_MEMORIES_INJECTED - 1}`);
    expect(block).not.toContain(`fact ${MAX_MEMORIES_INJECTED}`);
  });

  it('truncates oversized instructions', () => {
    const block = buildContextBlock({ name: 'w', instructions: 'x'.repeat(999_999) }, []);
    expect(block.length).toBeLessThan(MAX_INSTRUCTION_CHARS + 400);
  });

  it('drops blank memory strings', () => {
    const block = buildContextBlock(null, ['  ', 'real fact']);
    expect(block).toContain('real fact');
    expect(block).not.toContain('1. \n');
  });
});

describe('withContext', () => {
  it('returns the platform prompt untouched when there is no context', () => {
    expect(withContext(PLATFORM_SYSTEM_PROMPT, '').content).toBe(PLATFORM_SYSTEM_PROMPT);
  });

  it('appends the context block after the platform prompt', () => {
    const msg = withContext(PLATFORM_SYSTEM_PROMPT, 'WORKSPACE: test');
    expect(msg.role).toBe('system');
    expect(msg.content.startsWith(PLATFORM_SYSTEM_PROMPT)).toBe(true);
    expect(msg.content.endsWith('WORKSPACE: test')).toBe(true);
  });
});
