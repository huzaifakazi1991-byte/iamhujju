'use client';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T>(path: string, init?: RequestInit & { retry?: boolean }): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (res.status === 401 && !init?.retry) {
    const refresh = await fetch('/api/auth/refresh', { method: 'POST' });
    if (refresh.ok) return api<T>(path, { ...init, retry: true });
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    if (res.status === 403 && data.error?.toLowerCase().includes('verify your email') && typeof window !== 'undefined' && !window.location.pathname.startsWith('/verify')) {
      window.location.href = '/verify';
    }
    throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`);
  }
  return data;
}

export type StreamContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export async function streamSSE(
  path: string,
  body: unknown,
  onEvent: (ev: Record<string, unknown>) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() ?? '';
    for (const chunk of chunks) {
      const line = chunk.split('\n').find((l) => l.startsWith('data: '));
      if (!line) continue;
      try { onEvent(JSON.parse(line.slice(6)) as Record<string, unknown>); } catch { /* skip */ }
    }
  }
}

export async function streamChat(
  body: { model: string; messages: { role: string; content: string | StreamContentPart[] }[]; conversationId?: string | null; workspaceId?: string | null },
  onEvent: (ev: Record<string, unknown>) => void,
  signal?: AbortSignal,
): Promise<void> {
  await streamSSE('/api/chat', body, onEvent, signal);
}

export async function streamImage(
  body: { model: string; prompt: string; conversationId?: string | null; workspaceId?: string | null },
  onEvent: (ev: Record<string, unknown>) => void,
  signal?: AbortSignal,
): Promise<void> {
  await streamSSE('/api/image', body, onEvent, signal);
}
