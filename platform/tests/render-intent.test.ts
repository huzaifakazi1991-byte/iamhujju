import { describe, expect, it } from 'vitest';
import {
  buildRenderSystemHint,
  detectRenderIntent,
  intentFromMessages,
  parseRenderTags,
} from '../src/lib/render-intent';

describe('detectRenderIntent', () => {
  it('detects explicit image requests', () => {
    expect(detectRenderIntent('Generate an image of a red apple on a white table')).toEqual({
      kind: 'image',
      prompt: 'a red apple on a white table',
    });
  });

  it('detects video requests', () => {
    const r = detectRenderIntent('make a video of waves crashing on rocks');
    expect(r?.kind).toBe('video');
    expect(r?.prompt.toLowerCase()).toContain('waves');
  });

  it('detects casual phrasing', () => {
    expect(detectRenderIntent('can you draw a cat wearing a hat')?.kind).toBe('image');
    expect(detectRenderIntent('create a 5s animation of a sunrise over mountains')?.kind).toBe('video');
  });

  it('detects direct model mentions', () => {
    expect(detectRenderIntent('flux: a neon city at night')?.kind).toBe('image');
    expect(detectRenderIntent('wan 2.2, a drone shot over waterfalls')?.kind).toBe('video');
  });

  it('NEVER triggers on ordinary chat that merely mentions media', () => {
    expect(detectRenderIntent('What is image processing?')).toBeNull();
    expect(detectRenderIntent('How do videos work on the internet?')).toBeNull();
    expect(detectRenderIntent('Tell me about the history of photography')).toBeNull();
    expect(detectRenderIntent('Hi there!')).toBeNull();
    expect(detectRenderIntent('')).toBeNull();
  });

  it('caps the extracted prompt at 400 chars', () => {
    const r = detectRenderIntent(`generate an image of ${'x'.repeat(1000)}`);
    expect(r?.prompt.length).toBeLessThanOrEqual(400);
  });
});

describe('intentFromMessages', () => {
  it('uses the last user message', () => {
    const intent = intentFromMessages([
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: 'hi' },
      { role: 'user', content: 'make an image of a lighthouse in fog' },
    ]);
    expect(intent?.kind).toBe('image');
  });

  it('returns null when no user message asks for a render', () => {
    expect(intentFromMessages([{ role: 'user', content: 'explain quantum computing' }])).toBeNull();
  });

  it('handles array content parts', () => {
    const intent = intentFromMessages([
      { role: 'user', content: [{ type: 'text', text: 'draw a mountain sunrise' }] },
    ]);
    expect(intent?.kind).toBe('image');
  });
});

describe('buildRenderSystemHint', () => {
  it('instructs the exact tag format and stop-after-tag behaviour', () => {
    const hint = buildRenderSystemHint({ kind: 'video', prompt: 'x' });
    expect(hint).toContain('[RENDER_VIDEO:');
    expect(hint).toContain('stop immediately after it');
    expect(hint).toContain('ONE short friendly sentence');
  });
});

describe('parseRenderTags', () => {
  it('extracts image and video actions and strips the tags', () => {
    const { text, actions } = parseRenderTags(
      'Great choice!\n[RENDER_IMAGE: a red apple on a white table]',
    );
    expect(text).toBe('Great choice!');
    expect(actions).toEqual([{ kind: 'image', prompt: 'a red apple on a white table' }]);
  });

  it('supports multiple actions in one reply', () => {
    const { actions } = parseRenderTags(
      'pick one:\n[RENDER_IMAGE: apple]\n[RENDER_VIDEO: apple rotating]',
    );
    expect(actions).toHaveLength(2);
    expect(actions[1]).toEqual({ kind: 'video', prompt: 'apple rotating' });
  });

  it('leaves ordinary markdown untouched', () => {
    const src = '# Heading\n\nPlain **markdown** with [a link](https://x.y).';
    const { text, actions } = parseRenderTags(src);
    expect(text).toBe(src);
    expect(actions).toHaveLength(0);
  });

  it('is tolerant of whitespace inside the tag', () => {
    const { actions } = parseRenderTags('[RENDER_VIDEO:   ocean waves at dawn  ]');
    expect(actions[0]).toEqual({ kind: 'video', prompt: 'ocean waves at dawn' });
  });
});
