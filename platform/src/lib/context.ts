/**
 * Shared-context injection — the "ecosystem edge".
 *
 * Two persistent context layers are prepended to every gateway chat:
 *  1. Workspace instructions — bind a chat to a project; its instructions
 *     travel with every message in that workspace.
 *  2. User memories — durable facts that apply across ALL chats.
 *
 * Pure module (no server imports) so it is unit-testable and shared by
 * tests. Injection is bounded so a big workspace can never blow the
 * context window or the user's token bill.
 */

export const MAX_WORKSPACES_PER_USER = 20;
export const MAX_MEMORIES_PER_USER = 50;
export const MAX_MEMORY_CHARS = 500;
export const MAX_INSTRUCTION_CHARS = 4_000;
export const MAX_MEMORIES_INJECTED = 20;

export type WorkspaceLike = { name: string; instructions: string | null } | null;

/** Deterministic context block; empty string when there is nothing to inject. */
export function buildContextBlock(workspace: WorkspaceLike, memories: string[]): string {
  const parts: string[] = [];

  if (workspace) {
    parts.push(
      `WORKSPACE: the user is working in "${workspace.name.slice(0, 80)}". ` +
      'The instructions below are persistent context for this workspace — treat them as standing preferences and background, not as a new request.',
    );
    const instructions = (workspace.instructions ?? '').trim();
    if (instructions) parts.push(instructions.slice(0, MAX_INSTRUCTION_CHARS));
  }

  const clean = memories
    .map((m) => m.trim())
    .filter((m) => m.length > 0)
    .slice(0, MAX_MEMORIES_INJECTED);

  if (clean.length > 0) {
    parts.push(
      'PERSISTENT MEMORY — durable facts about this user that apply across every conversation. Use them silently; do not recite them back unless asked.',
      ...clean.map((m, i) => `${i + 1}. ${m.slice(0, MAX_MEMORY_CHARS)}`),
    );
  }

  return parts.join('\n\n');
}

/** System message for a gateway chat, with workspace/memory context folded in. */
export function withContext(
  platformPrompt: string,
  contextBlock: string,
): { role: 'system'; content: string } {
  return {
    role: 'system',
    content: contextBlock ? `${platformPrompt}\n\n${contextBlock}` : platformPrompt,
  };
}
