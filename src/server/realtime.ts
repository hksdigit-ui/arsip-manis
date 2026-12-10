import type http from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { verifyAccessToken } from './auth.ts';

export interface RealtimeNotificationPayload {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: string;
  isRead: boolean;
  relatedEntity?: string | null;
  relatedId?: string | null;
  createdAt: string | Date;
}

interface TrackedSocket extends WebSocket {
  isAlive?: boolean;
  userId?: string;
}

const userSockets = new Map<string, Set<TrackedSocket>>();
let wssInstance: WebSocketServer | null = null;

function registerSocket(userId: string, ws: TrackedSocket) {
  ws.userId = userId;
  ws.isAlive = true;
  let set = userSockets.get(userId);
  if (!set) {
    set = new Set<TrackedSocket>();
    userSockets.set(userId, set);
  }
  set.add(ws);

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('close', () => {
    const existing = userSockets.get(userId);
    if (existing) {
      existing.delete(ws);
      if (existing.size === 0) {
        userSockets.delete(userId);
      }
    }
  });
}

export function initRealtimeServer(httpServer: http.Server) {
  if (wssInstance) return wssInstance;

  const wss = new WebSocketServer({ noServer: true });
  wssInstance = wss;

  const heartbeatInterval = setInterval(() => {
    wss.clients.forEach((client) => {
      const tracked = client as TrackedSocket;
      if (tracked.isAlive === false) {
        tracked.terminate();
        return;
      }
      tracked.isAlive = false;
      tracked.ping();
    });
  }, 30_000);

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  httpServer.on('upgrade', async (req, socket, head) => {
    try {
      const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (reqUrl.pathname !== '/ws/notifications') {
        return;
      }

      const token = reqUrl.searchParams.get('token')?.trim();
      if (!token) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      const verifiedUser = await verifyAccessToken(token);
      if (!verifiedUser) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        const tracked = ws as TrackedSocket;
        registerSocket(verifiedUser.id, tracked);
        if (tracked.readyState === WebSocket.OPEN) {
          tracked.send(
            JSON.stringify({
              type: 'connected',
              userId: verifiedUser.id,
            })
          );
        }
      });
    } catch {
      socket.destroy();
    }
  });

  return wss;
}

export function pushNotificationsToUsers(items: RealtimeNotificationPayload[]) {
  for (const item of items) {
    const sockets = userSockets.get(item.userId);
    if (!sockets || sockets.size === 0) continue;

    const payload = JSON.stringify({
      type: 'notification:new',
      notification: {
        ...item,
        createdAt:
          item.createdAt instanceof Date ? item.createdAt.toISOString() : item.createdAt,
      },
    });

    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }
}

export function broadcastDataRefresh(eventType: string, targetUserIds?: string[]) {
  const payload = JSON.stringify({
    type: 'data:refresh',
    eventType,
  });

  if (targetUserIds && targetUserIds.length > 0) {
    for (const uid of new Set(targetUserIds)) {
      const sockets = userSockets.get(uid);
      if (!sockets) continue;
      for (const ws of sockets) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(payload);
        }
      }
    }
    return;
  }

  for (const sockets of userSockets.values()) {
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }
}
