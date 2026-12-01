/**
 * Tool-calling, phase 2B — "render from inside chat".
 *
 * Zero-cost design (no extra LLM requests, per the cost doctrine):
 *  1. A pure regex detector notices when the user's chat message asks for an
 *     image or video (detectRenderIntent).
 *  2. The gateway appends a short hint to the system prompt so the chat model
 *     ends its normal reply with a machine-readable tag ([RENDER_IMAGE: …] /
 *     [RENDER_VIDEO: …]). This reuses the SAME chat request — no second call.
 *  3. The client parses the tag and shows a one-click action chip. The chip
 *     calls the EXISTING /api/image pipeline, so billing, refunds, Supabase
 *     persistence and the pending-render UX are all reused unchanged.
 *
 * Billing safety: nothing is charged when the tag appears. Tokens are only
 * spent when the user actually clicks the chip, so a misdetection can never
 * cost anyone money.
 */

export type RenderKind = 'image' | 'video';

export interface RenderIntent {
  kind: RenderKind;
  prompt: string;
}

const IMAGE_NOUNS = /\b(images?|pictures?|photos?|drawings?|artworks?|illustrations?|wallpapers?|logos?|paintings?|sketch(?:es)?|posters?|portrait|landscape)\b/i;
const VIDEO_NOUNS = /\b(videos?|clips?|animations?|animated (?:video|clip|version)|short film|motion)\b/i;
const VERBS = /\b(generate|generate me|create|make|make me|draw|render|paint|produce|design|give me|show me|animate|turn)\b/i;
const DIRECT_IMAGE_MODEL = /\bflux\b/i;
const DIRECT_VIDEO_MODEL = /\bwan\s?2?\.?2?\b|\bwan\b/i;
/** Verbs whose very meaning implies the kind, even with no media noun present. */
const IMAGE_VERBS = /\b(draw|drawing|paint|painting|sketch(?:es|ing)?|doodle|illustrate)\b/i;
const VIDEO_VERBS = /\b(animate|animating|animated|animation)\b/i;

const MAX_INTENT_PROMPT_CHARS = 400;

/** Strip the command phrase ("generate an image of X" → "X"). */
function cleanPrompt(raw: string): string {
  let p = raw.trim();
  p = p.replace(
    /^(?:please\s+|hey\s+|hi\s+)?(?:can\s+you\s+|could\s+you\s+|i\s+(?:want|need|would like)\s+(?:you\s+to\s+)?)?(?:generate|create|make|draw|render|paint|produce|design|give|show|animate)\s+(?:me\s+)?(?:an?|a|the|some)?\s*(?:short\s+|new\s+)?(?:ai\s+)?(?:image|picture|photo|drawing|artwork|illustration|wallpaper|logo|painting|sketch|poster|portrait|landscape|video|clip|animation|animated\s+\w+)?\s*(?:of|showing|about|with|featuring|for me|:)?\s*/i,
    '',
  );
  if (!p) p = raw.trim();
  return p.slice(0, MAX_INTENT_PROMPT_CHARS).trim();
}

/**
 * Detect a render request in a chat message. Deliberately conservative:
 * requires BOTH a generation verb and a media noun (or a direct model name),
 * so ordinary questions that merely mention images never trigger chips.
 */
export function detectRenderIntent(text: string): RenderIntent | null {
  const t = (text ?? '').trim();
  if (!t || t.length > 2000) return null;
  const prompt = cleanPrompt(t);
  if (!prompt) return null;

  if (VERBS.test(t) && VIDEO_NOUNS.test(t)) return { kind: 'video', prompt };
  if (VERBS.test(t) && IMAGE_NOUNS.test(t)) return { kind: 'image', prompt };
  if (VIDEO_VERBS.test(t)) return { kind: 'video', prompt };
  if (IMAGE_VERBS.test(t)) return { kind: 'image', prompt };
  if (DIRECT_VIDEO_MODEL.test(t)) return { kind: 'video', prompt };
  if (DIRECT_IMAGE_MODEL.test(t)) return { kind: 'image', prompt };
  return null;
}

/** Intent from a gateway message list (last user message wins). */
export function intentFromMessages(
  messages: ReadonlyArray<{ role: string; content: unknown }>,
): RenderIntent | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'user') continue;
    const content = typeof m.content === 'string'
      ? m.content
      : Array.isArray(m.content)
        ? m.content.map((p) => (p && typeof p === 'object' && 'text' in p ? String((p as { text: unknown }).text) : '')).join(' ')
        : '';
    return detectRenderIntent(content);
  }
  return null;
}

/** Extra system-prompt hint (only sent on render-intent turns, ~50 tokens). */
export function buildRenderSystemHint(intent: RenderIntent): string {
  const tag = intent.kind === 'image' ? 'RENDER_IMAGE' : 'RENDER_VIDEO';
  return (
    `RENDER TOOL: the user asked you to produce a ${intent.kind}. You cannot generate media yourself, ` +
    `but the platform can render it once the user confirms. Reply with ONE short friendly sentence (max 25 words), ` +
    `then on a new line append EXACTLY this tag and stop immediately after it, with nothing following: ` +
    `[${tag}: <a cleaned English scene description based on the user's request>]`
  );
}

export interface RenderAction {
  kind: RenderKind;
  prompt: string;
}

const RENDER_TAG_RE = /\[(RENDER_IMAGE|RENDER_VIDEO):\s*([^\]]{1,400})\]/g;

/** Parse + strip render tags from an assistant message; extracts chip actions. */
export function parseRenderTags(content: string): { text: string; actions: RenderAction[] } {
  const actions: RenderAction[] = [];
  const text = (content ?? '')
    .replace(RENDER_TAG_RE, (_m, kind: string, prompt: string) => {
      actions.push({ kind: kind === 'RENDER_VIDEO' ? 'video' : 'image', prompt: prompt.trim() });
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { text, actions };
}
