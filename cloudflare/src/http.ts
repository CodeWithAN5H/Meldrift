import type { ErrorCode } from '../../shared/contract';

/* Small response helpers shared by the Worker. The Bun adapter emits the same
   shape, so a client cannot tell the providers apart on the wire. */

export function corsHeaders(origin: string | null): Record<string, string> {
  return {
    'access-control-allow-origin': origin ?? '*',
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
}

export function json(data: unknown, status = 200, origin: string | null = null): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders(origin),
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export function fail(
  message: string,
  status = 400,
  origin: string | null = null,
  code?: ErrorCode,
): Response {
  return json(code ? { error: message, code } : { error: message }, status, origin);
}

export async function readJson<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}
