import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { SignalingService, parseAllowedOrigins, type SocketData } from './app';

/* --------------------------------------------------------------------------
   Meldrift signaling service

   Environment:
     MELDRIFT_PORT   default 8787
     MELDRIFT_HOST   default 127.0.0.1 (set 0.0.0.0 only behind TLS/proxy)
     MELDRIFT_DATA   default ./data/meldrift.db
     MELDRIFT_TRUST_PROXY   set 1 only behind a proxy you control, so
                            X-Forwarded-For is used for rate limiting

   Voice (M3) ICE configuration, advertised to signed-in clients only:
     MELDRIFT_STUN_URLS     comma-separated stun:/stuns: URLs
                            default stun:stun.l.google.com:19302
     MELDRIFT_TURN_URLS     comma-separated turn:/turns: URLs (none by default)
     MELDRIFT_TURN_USERNAME TURN username (pair with a credential)
     MELDRIFT_TURN_CREDENTIAL TURN password for that username
     MELDRIFT_TURN_SECRET   coturn static-auth-secret; preferred, because each
                            response mints a short-lived credential instead
     MELDRIFT_TURN_TTL_SECONDS  lifetime of a minted credential (1h default)

   Without TURN, two peers behind symmetric NATs cannot connect. Relaying is
   the operator's cost; see docs/VOICE.md.

   Group size:
     MELDRIFT_MAX_ROOM_MEMBERS   people per room, host included (default 3).
                                 This also bounds voice, spectators and control.

   Sessions:
     MELDRIFT_SESSION_DAYS       fixed session lifetime in days (default 30,
                                 clamped to 1-90). Same rule as the Cloudflare
                                 adapter.

   Browser origins:
     MELDRIFT_ALLOWED_ORIGINS    comma-separated origins allowed to call this
                                 service. Empty accepts any origin (local mode);
                                 when set, a request that carries an Origin must
                                 match it. Native clients send no Origin and are
                                 always accepted.
   -------------------------------------------------------------------------- */

const port = Number(process.env.MELDRIFT_PORT ?? 8787);
const hostname = process.env.MELDRIFT_HOST ?? '127.0.0.1';
const dataPath = resolve(process.env.MELDRIFT_DATA ?? './data/meldrift.db');

function urlList(value: string | undefined): string[] | undefined {
  const list = value
    ?.split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return list && list.length > 0 ? list : undefined;
}

mkdirSync(dirname(dataPath), { recursive: true });
const service = new SignalingService(dataPath, {
  trustProxy: process.env.MELDRIFT_TRUST_PROXY === '1',
  maxRoomMembers: process.env.MELDRIFT_MAX_ROOM_MEMBERS
    ? Number(process.env.MELDRIFT_MAX_ROOM_MEMBERS)
    : undefined,
  allowedOrigins: parseAllowedOrigins(process.env.MELDRIFT_ALLOWED_ORIGINS),
  sessionTtlMs: process.env.MELDRIFT_SESSION_DAYS
    ? Number(process.env.MELDRIFT_SESSION_DAYS) * 24 * 60 * 60 * 1000
    : undefined,
  voice: {
    stunUrls: urlList(process.env.MELDRIFT_STUN_URLS),
    turnUrls: urlList(process.env.MELDRIFT_TURN_URLS),
    turnUsername: process.env.MELDRIFT_TURN_USERNAME || undefined,
    turnCredential: process.env.MELDRIFT_TURN_CREDENTIAL || undefined,
    turnSecret: process.env.MELDRIFT_TURN_SECRET || undefined,
    turnTtlSeconds: process.env.MELDRIFT_TURN_TTL_SECONDS
      ? Number(process.env.MELDRIFT_TURN_TTL_SECONDS)
      : undefined,
  },
});

const server = Bun.serve<SocketData>({ 
  port,
  hostname,
  maxRequestBodySize: 64 * 1024,
  async fetch(request, bunServer) {
    return (await service.handle(request, bunServer)) ?? new Response('Not found', { status: 404 });
  },
  websocket: {
    idleTimeout: 90,
    maxPayloadLength: 64 * 1024,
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
  error(error) {
    console.error('[meldrift] unhandled', error);
    return new Response('Server error', { status: 500 });
  },
});

console.log(`Meldrift signaling listening on http://${server.hostname}:${server.port}`);
console.log(`Database: ${dataPath}`);
console.log(
  `Groups: up to ${service.maxRoomMembers} people · TURN: ${service.turnStatus().mode}`,
);

function shutdown(): void {
  console.log('Shutting down Meldrift signaling…');
  server.stop(true);
  service.close();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// If the desktop shell crashes or is force-closed, this sidecar must not keep
// running invisibly. Poll the parent PID instead of watching stdin: Bun reports
// EOF on a piped stdin immediately in a compiled Windows executable, which
// would make a healthy server shut itself down. Plain `bun run start` does not
// set this.
if (process.env.MELDRIFT_PARENT_WATCH === '1') {
  const parent = process.ppid;
  const watch = setInterval(() => {
    try {
      process.kill(parent, 0);
    } catch {
      shutdown();
    }
  }, 1000);
  watch.unref?.();
}
