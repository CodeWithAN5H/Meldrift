import type { Server } from 'bun';
import type { ServerEvent } from '../../shared/protocol';
import { SignalingService, type ServiceOptions, type SocketData } from '../src/app';

/* Shared harness for the in-process Bun service. The contract suite in
   contract.test.ts can also be pointed at any other adapter with
   MELDRIFT_CONTRACT_URL, which is how the Cloudflare Worker is verified. */

export interface Harness {
  service: SignalingService;
  server: Server<SocketData>;
  base: string;
  wsBase: string;
  stop: () => void;
}

export function startServer(options: ServiceOptions = {}, dbPath = ':memory:'): Harness {
  const service = new SignalingService(dbPath, options);
  const server = Bun.serve<SocketData>({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request, socketServer) {
      return (
        (await service.handle(request, socketServer)) ?? new Response('Not found', { status: 404 })
      );
    },
    websocket: {
      open(socket) {
        service.onOpen(socket);
      },
      message(socket, message) {
        service.onMessage(socket, message as string | Buffer);
      },
      close(socket) {
        service.onClose(socket);
      },
    },
  });
  return {
    service,
    server,
    base: `http://127.0.0.1:${server.port}`,
    wsBase: `ws://127.0.0.1:${server.port}`,
    stop: () => {
      server.stop(true);
      service.close();
    },
  };
}

export interface ApiResult {
  status: number;
  data: any;
}

export function apiOn(base: string) {
  return async function api(
    path: string,
    init: RequestInit = {},
    token?: string,
  ): Promise<ApiResult> {
    const headers = new Headers(init.headers);
    headers.set('content-type', 'application/json');
    if (token) headers.set('authorization', `Bearer ${token}`);
    const response = await fetch(base + path, { ...init, headers });
    const text = await response.text();
    return { status: response.status, data: text ? JSON.parse(text) : null };
  };
}

let counter = 0;
export function uniqueUsername(prefix = 'player'): string {
  counter += 1;
  return `${prefix}${counter}${Date.now().toString(36).slice(-5)}`.slice(0, 24);
}

export type Registered = {
  token: string;
  user: { id: string; username: string; displayName: string };
  username: string;
};

export async function registerUserOn(base: string, displayName = 'Player'): Promise<Registered> {
  const api = apiOn(base);
  const username = uniqueUsername();
  const result = await api('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username, password: 'correct-horse-1', displayName }),
  });
  if (result.status !== 201) {
    throw new Error(`register failed: ${result.status} ${JSON.stringify(result.data)}`);
  }
  return { token: result.data.token as string, user: result.data.user, username };
}

export interface Socket {
  ws: WebSocket;
  events: ServerEvent[];
  send: (event: unknown) => void;
  close: () => void;
}

export async function connectTo(wsBase: string, token: string): Promise<Socket> {
  const ws = new WebSocket(`${wsBase}/ws?token=${token}`);
  const events: ServerEvent[] = [];
  ws.addEventListener('message', (event) => {
    events.push(JSON.parse(String(event.data)) as ServerEvent);
  });
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', () => reject(new Error('socket failed')), { once: true });
  });
  return { ws, events, send: (event) => ws.send(JSON.stringify(event)), close: () => ws.close() };
}

export async function waitFor(
  events: ServerEvent[],
  predicate: (event: ServerEvent) => boolean,
  timeoutMs = 4000,
): Promise<ServerEvent> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = events.find(predicate);
    if (found) return found;
    await Bun.sleep(10);
  }
  throw new Error(`Timed out. Events seen: ${JSON.stringify(events)}`);
}
