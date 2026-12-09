import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { WebSocketServer, WebSocket } from 'ws';

type DeviceRole = 'CAMERA' | 'MONITOR';
type DeviceStatus = 'STREAMING' | 'ONLINE' | 'OFFLINE';
type SocketClientRole = 'CAMERA' | 'MONITOR' | 'DASHBOARD';

interface StoredUser {
  id: number;
  nickname: string;
  email: string;
  passwordHash: string;
  role: 'USER' | 'ADMIN';
  createdAt: string;
  updatedAt: string;
}

interface StoredDevice {
  id: number;
  userId: number;
  deviceId: string;
  deviceName: string;
  deviceRole: DeviceRole;
  lastSeenAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface StoreSnapshot {
  nextUserId: number;
  nextDeviceId: number;
  users: StoredUser[];
  devices: StoredDevice[];
}

interface AuthenticatedRequest extends Request {
  userEmail?: string;
}

interface SignalingPeer {
  socketId: string;
  ws: WebSocket;
  roomId: string;
  deviceId: string;
  deviceName: string;
  role: SocketClientRole;
  isStreaming: boolean;
  connectedAt: string;
  isAlive: boolean;
}

const PORT = 3000;
const HOST = '0.0.0.0';
const JWT_EXPIRES_IN = '12h';
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'homeeye-store.json');

// --- Persistent In-Memory Store ---
let nextUserId = 1;
let nextDeviceId = 1;
const usersByEmail = new Map<string, StoredUser>();
const devicesByUserId = new Map<number, Map<string, StoredDevice>>();

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function loadStore(): void {
  try {
    if (!fs.existsSync(STORE_PATH)) return;
    const raw = fs.readFileSync(STORE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as StoreSnapshot;
    nextUserId = parsed.nextUserId || 1;
    nextDeviceId = parsed.nextDeviceId || 1;
    for (const user of parsed.users || []) {
      usersByEmail.set(user.email.toLowerCase(), user);
    }
    for (const device of parsed.devices || []) {
      let userDevices = devicesByUserId.get(device.userId);
      if (!userDevices) {
        userDevices = new Map<string, StoredDevice>();
        devicesByUserId.set(device.userId, userDevices);
      }
      userDevices.set(device.deviceId, device);
    }
  } catch (err) {
    console.warn('[HomeEye] Failed to load persisted store, starting fresh:', err);
  }
}

function saveStore(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const devices: StoredDevice[] = [];
    for (const map of devicesByUserId.values()) {
      for (const d of map.values()) {
        devices.push(d);
      }
    }
    const snapshot: StoreSnapshot = {
      nextUserId,
      nextDeviceId,
      users: Array.from(usersByEmail.values()),
      devices,
    };
    fs.writeFileSync(STORE_PATH, JSON.stringify(snapshot, null, 2), 'utf-8');
  } catch (err) {
    console.warn('[HomeEye] Failed to persist store to disk:', err);
  }
}

loadStore();

// --- Signaling Room Registry ---
// roomId (user email) -> Map<socketId, SignalingPeer>
const rooms = new Map<string, Map<string, SignalingPeer>>();

function getRoom(roomId: string): Map<string, SignalingPeer> {
  let room = rooms.get(roomId);
  if (!room) {
    room = new Map<string, SignalingPeer>();
    rooms.set(roomId, room);
  }
  return room;
}

function getLivePresenceForRoom(roomId: string): Map<string, { status: DeviceStatus; activeViewers: number }> {
  const result = new Map<string, { status: DeviceStatus; activeViewers: number }>();
  const room = rooms.get(roomId);
  if (!room) return result;

  let totalMonitors = 0;
  for (const peer of room.values()) {
    if (peer.role === 'MONITOR') {
      totalMonitors += 1;
    }
  }

  for (const peer of room.values()) {
    if (!peer.deviceId) continue;
    const prev = result.get(peer.deviceId);
    const status: DeviceStatus =
      peer.role === 'CAMERA' && peer.isStreaming
        ? 'STREAMING'
        : prev?.status === 'STREAMING'
          ? 'STREAMING'
          : 'ONLINE';
    result.set(peer.deviceId, {
      status,
      activeViewers: status === 'STREAMING' ? totalMonitors : 0,
    });
  }
  return result;
}

function buildDevicesResponse(user: StoredUser) {
  const userDevices = devicesByUserId.get(user.id);
  const livePresence = getLivePresenceForRoom(user.email);
  const list = userDevices ? Array.from(userDevices.values()) : [];

  return list
    .map((d) => {
      const live = livePresence.get(d.deviceId);
      const status: DeviceStatus = live ? live.status : 'OFFLINE';
      return {
        deviceId: d.deviceId,
        deviceName: d.deviceName,
        deviceRole: d.deviceRole,
        status,
        activeViewers: live ? live.activeViewers : 0,
        lastSeenAt: live ? new Date().toISOString() : d.lastSeenAt,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
      };
    })
    .sort((a, b) => {
      const rank = { STREAMING: 0, ONLINE: 1, OFFLINE: 2 };
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
      return b.updatedAt.localeCompare(a.updatedAt);
    });
}

function broadcastPresence(roomId: string): void {
  const room = rooms.get(roomId);
  if (!room || room.size === 0) return;

  const user = usersByEmail.get(roomId);
  const devices = user ? buildDevicesResponse(user) : [];
  const activeCameras = Array.from(room.values())
    .filter((p) => p.role === 'CAMERA' && p.isStreaming)
    .map((p) => ({
      deviceId: p.deviceId,
      deviceName: p.deviceName,
      socketId: p.socketId,
    }));

  const payload = JSON.stringify({
    type: 'presence:update',
    devices,
    activeCameras,
    timestamp: new Date().toISOString(),
  });

  for (const peer of room.values()) {
    if (peer.ws.readyState === WebSocket.OPEN) {
      peer.ws.send(payload);
    }
  }
}

function createToken(email: string): string {
  return jwt.sign({ sub: email }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}

function verifyJwtToken(token: string): string | null {
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (typeof decoded === 'object' && decoded && typeof decoded.sub === 'string') {
      return decoded.sub.toLowerCase();
    }
    return null;
  } catch {
    return null;
  }
}

function authMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ message: '인증 토큰이 필요합니다.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const email = verifyJwtToken(token);
  if (!email) {
    res.status(401).json({ message: '유효하지 않거나 만료된 토큰입니다.' });
    return;
  }
  req.userEmail = email;
  next();
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function bootstrap(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // --- Auth Routes (Compatible with HomeEyeData /users/*) ---
  app.post('/users/new', (req: Request, res: Response) => {
    const nickname = typeof req.body?.nickname === 'string' ? req.body.nickname.trim() : '';
    const emailRaw = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const email = emailRaw.toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    const errors: Record<string, string> = {};
    if (!nickname) {
      errors.nickname = '닉네임은 필수 입력 값입니다.';
    } else if (nickname.length > 50) {
      errors.nickname = '닉네임은 50자 이하로 입력해주세요.';
    }
    if (!email) {
      errors.email = '이메일은 필수 입력 값입니다.';
    } else if (!EMAIL_REGEX.test(email)) {
      errors.email = '올바른 이메일 형식으로 입력해주세요.';
    }
    if (!password) {
      errors.password = '비밀번호는 필수 입력 값입니다.';
    } else if (password.length < 8 || password.length > 20) {
      errors.password = '비밀번호는 8자 이상, 20자 이하로 입력해주세요.';
    }

    if (Object.keys(errors).length > 0) {
      res.status(400).json(errors);
      return;
    }

    if (usersByEmail.has(email)) {
      res.status(400).json({ message: '이미 가입된 회원입니다.' });
      return;
    }

    const now = new Date().toISOString();
    const newUser: StoredUser = {
      id: nextUserId++,
      nickname,
      email,
      passwordHash: hashPassword(password),
      role: 'USER',
      createdAt: now,
      updatedAt: now,
    };

    usersByEmail.set(email, newUser);
    devicesByUserId.set(newUser.id, new Map());
    saveStore();

    res.status(201).json({
      message: '회원가입이 성공적으로 완료되었습니다.',
      user: {
        email: newUser.email,
        nickname: newUser.nickname,
        role: newUser.role,
      },
    });
  });

  app.post('/users/login', (req: Request, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    const user = usersByEmail.get(email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ message: '이메일 또는 비밀번호가 일치하지 않습니다.' });
      return;
    }

    const token = createToken(user.email);
    res.status(200).json({
      token,
      message: '로그인 성공',
      user: {
        email: user.email,
        nickname: user.nickname,
        role: user.role,
      },
    });
  });

  app.post('/users/demo', (_req: Request, res: Response) => {
    const demoEmail = 'demo@homeeye.app';
    let demoUser = usersByEmail.get(demoEmail);
    const now = new Date().toISOString();

    if (!demoUser) {
      demoUser = {
        id: nextUserId++,
        nickname: '홈아이 체험 계정',
        email: demoEmail,
        passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
        role: 'USER',
        createdAt: now,
        updatedAt: now,
      };
      usersByEmail.set(demoEmail, demoUser);

      const demoDevices = new Map<string, StoredDevice>();
      const starterDevices: Array<{ deviceId: string; deviceName: string; deviceRole: DeviceRole }> = [
        { deviceId: 'demo-cam-living-room', deviceName: '거실 메인 CCTV', deviceRole: 'CAMERA' },
        { deviceId: 'demo-cam-entrance', deviceName: '현관 입구 카메라', deviceRole: 'CAMERA' },
        { deviceId: 'demo-viewer-desktop', deviceName: '관제 데스크톱 뷰어', deviceRole: 'MONITOR' },
      ];
      for (const item of starterDevices) {
        demoDevices.set(item.deviceId, {
          id: nextDeviceId++,
          userId: demoUser.id,
          deviceId: item.deviceId,
          deviceName: item.deviceName,
          deviceRole: item.deviceRole,
          lastSeenAt: now,
          createdAt: now,
          updatedAt: now,
        });
      }
      devicesByUserId.set(demoUser.id, demoDevices);
      saveStore();
    }

    const token = createToken(demoUser.email);
    res.status(200).json({
      token,
      message: '체험 계정으로 로그인했습니다.',
      user: {
        email: demoUser.email,
        nickname: demoUser.nickname,
        role: demoUser.role,
      },
    });
  });

  app.get('/users/me', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const user = req.userEmail ? usersByEmail.get(req.userEmail) : undefined;
    if (!user) {
      res.status(404).json({ message: '사용자를 찾을 수 없습니다.' });
      return;
    }
    res.json({
      email: user.email,
      nickname: user.nickname,
      role: user.role,
    });
  });

  // --- Device Routes (Compatible with HomeEyeData /api/devices + Rename/Delete) ---
  app.get('/api/devices', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const user = req.userEmail ? usersByEmail.get(req.userEmail) : undefined;
    if (!user) {
      res.status(404).json({ message: '사용자를 찾을 수 없습니다.' });
      return;
    }
    res.json(buildDevicesResponse(user));
  });

  app.post('/api/devices', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const user = req.userEmail ? usersByEmail.get(req.userEmail) : undefined;
    if (!user) {
      res.status(404).json({ message: '사용자를 찾을 수 없습니다.' });
      return;
    }

    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : '';
    const deviceName = typeof req.body?.deviceName === 'string' ? req.body.deviceName.trim() : '';
    const deviceRole = req.body?.deviceRole;

    if (!deviceId || deviceId.length > 100) {
      res.status(400).json({ message: '올바른 기기 식별자(deviceId)가 필요합니다.' });
      return;
    }
    if (!deviceName || deviceName.length > 60) {
      res.status(400).json({ message: '기기 이름은 1~60자 이내로 입력해주세요.' });
      return;
    }
    if (deviceRole !== 'CAMERA' && deviceRole !== 'MONITOR') {
      res.status(400).json({ message: '기기 역할은 CAMERA 또는 MONITOR여야 합니다.' });
      return;
    }

    let userDevices = devicesByUserId.get(user.id);
    if (!userDevices) {
      userDevices = new Map<string, StoredDevice>();
      devicesByUserId.set(user.id, userDevices);
    }

    const now = new Date().toISOString();
    const existing = userDevices.get(deviceId);
    if (existing) {
      existing.deviceName = deviceName;
      existing.deviceRole = deviceRole;
      existing.lastSeenAt = now;
      existing.updatedAt = now;
    } else {
      userDevices.set(deviceId, {
        id: nextDeviceId++,
        userId: user.id,
        deviceId,
        deviceName,
        deviceRole,
        lastSeenAt: now,
        createdAt: now,
        updatedAt: now,
      });
    }

    saveStore();
    broadcastPresence(user.email);
    res.status(200).json({
      message: '기기가 등록되었습니다.',
      devices: buildDevicesResponse(user),
    });
  });

  app.patch('/api/devices/:deviceId', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const user = req.userEmail ? usersByEmail.get(req.userEmail) : undefined;
    if (!user) {
      res.status(404).json({ message: '사용자를 찾을 수 없습니다.' });
      return;
    }

    const targetId = String(req.params.deviceId || '').trim();
    const userDevices = devicesByUserId.get(user.id);
    const device = userDevices?.get(targetId);

    if (!device) {
      res.status(404).json({ message: '해당 기기를 찾을 수 없습니다.' });
      return;
    }

    if (typeof req.body?.deviceName === 'string') {
      const nextName = req.body.deviceName.trim();
      if (!nextName || nextName.length > 60) {
        res.status(400).json({ message: '기기 이름은 1~60자 이내로 입력해주세요.' });
        return;
      }
      device.deviceName = nextName;
    }

    if (req.body?.deviceRole === 'CAMERA' || req.body?.deviceRole === 'MONITOR') {
      device.deviceRole = req.body.deviceRole;
    }

    device.updatedAt = new Date().toISOString();
    saveStore();
    broadcastPresence(user.email);

    res.json({
      message: '기기 정보가 수정되었습니다.',
      devices: buildDevicesResponse(user),
    });
  });

  app.delete('/api/devices/:deviceId', authMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const user = req.userEmail ? usersByEmail.get(req.userEmail) : undefined;
    if (!user) {
      res.status(404).json({ message: '사용자를 찾을 수 없습니다.' });
      return;
    }

    const targetId = String(req.params.deviceId || '').trim();
    const userDevices = devicesByUserId.get(user.id);
    if (!userDevices || !userDevices.has(targetId)) {
      res.status(404).json({ message: '삭제할 기기를 찾을 수 없습니다.' });
      return;
    }

    userDevices.delete(targetId);
    saveStore();
    broadcastPresence(user.email);

    res.json({
      message: '기기가 삭제되었습니다.',
      devices: buildDevicesResponse(user),
    });
  });

  // --- Health check ---
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'HomeEye Unified Server' });
  });

  // --- Mount Vite Middleware (Dev) or Static Dist (Prod) ---
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // --- HTTP + WebSocket Server on Port 3000 ---
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/signaling' });

  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    const parsedUrl = new URL(req.url || '/signaling', `http://${req.headers.host || 'localhost'}`);
    const token = parsedUrl.searchParams.get('token') || '';
    const deviceId = (parsedUrl.searchParams.get('deviceId') || '').trim() || `ephemeral-${crypto.randomUUID()}`;
    const rawRole = (parsedUrl.searchParams.get('role') || 'DASHBOARD').toUpperCase();
    const role: SocketClientRole =
      rawRole === 'CAMERA' || rawRole === 'MONITOR' || rawRole === 'DASHBOARD' ? rawRole : 'DASHBOARD';
    const deviceName = (parsedUrl.searchParams.get('deviceName') || '').trim() || '등록 기기';

    const roomId = verifyJwtToken(token);
    if (!roomId) {
      ws.close(4001, 'Unauthorized signaling token');
      return;
    }

    const socketId = crypto.randomUUID();
    const peer: SignalingPeer = {
      socketId,
      ws,
      roomId,
      deviceId,
      deviceName,
      role,
      isStreaming: role === 'CAMERA',
      connectedAt: new Date().toISOString(),
      isAlive: true,
    };

    const room = getRoom(roomId);
    room.set(socketId, peer);

    // Update lastSeenAt if registered device
    const user = usersByEmail.get(roomId);
    if (user) {
      const existingDev = devicesByUserId.get(user.id)?.get(deviceId);
      if (existingDev) {
        existingDev.lastSeenAt = new Date().toISOString();
      }
    }

    // Send initial connection ack + presence snapshot
    ws.send(
      JSON.stringify({
        type: 'connected',
        socketId,
        deviceId,
        role,
      }),
    );
    broadcastPresence(roomId);

    ws.on('pong', () => {
      peer.isAlive = true;
    });

    ws.on('message', (rawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString());
      } catch {
        return;
      }

      const msgType = typeof msg.type === 'string' ? msg.type : '';
      const targetSocketId = typeof msg.targetSocketId === 'string' ? msg.targetSocketId : '';
      const targetDeviceId = typeof msg.targetDeviceId === 'string' ? msg.targetDeviceId : '';

      if (msgType === 'camera_ready') {
        peer.role = 'CAMERA';
        peer.isStreaming = true;
        if (typeof msg.deviceName === 'string' && msg.deviceName.trim()) {
          peer.deviceName = msg.deviceName.trim();
        }
        broadcastPresence(roomId);
      } else if (msgType === 'camera_stopped') {
        peer.isStreaming = false;
        broadcastPresence(roomId);
      }

      const outbound = JSON.stringify({
        ...msg,
        fromSocketId: peer.socketId,
        fromDeviceId: peer.deviceId,
        fromDeviceName: peer.deviceName,
        fromRole: peer.role,
      });

      // Targeted routing by socketId first
      if (targetSocketId) {
        const target = room.get(targetSocketId);
        if (target && target.ws.readyState === WebSocket.OPEN) {
          target.ws.send(outbound);
        }
        return;
      }

      // Targeted routing by deviceId (e.g., viewer connecting to a specific camera)
      if (targetDeviceId) {
        for (const other of room.values()) {
          if (
            other.socketId !== peer.socketId &&
            other.deviceId === targetDeviceId &&
            other.ws.readyState === WebSocket.OPEN
          ) {
            other.ws.send(outbound);
          }
        }
        return;
      }

      // Default room broadcast to other peers (original HomeEye compatibility)
      for (const other of room.values()) {
        if (other.socketId !== peer.socketId && other.ws.readyState === WebSocket.OPEN) {
          if (msgType === 'viewer_ready' && other.role !== 'CAMERA') continue;
          if (msgType === 'camera_ready' && other.role !== 'MONITOR') continue;
          other.ws.send(outbound);
        }
      }
    });

    ws.on('close', () => {
      const currentRoom = rooms.get(roomId);
      if (currentRoom) {
        currentRoom.delete(socketId);
        // Notify other peers that this peer disconnected
        const leavePayload = JSON.stringify({
          type: 'peer_disconnected',
          fromSocketId: socketId,
          fromDeviceId: peer.deviceId,
          fromRole: peer.role,
        });
        for (const other of currentRoom.values()) {
          if (other.ws.readyState === WebSocket.OPEN) {
            other.ws.send(leavePayload);
          }
        }
        if (currentRoom.size === 0) {
          rooms.delete(roomId);
        } else {
          broadcastPresence(roomId);
        }
      }
    });
  });

  // Periodic heartbeat to clear dead sockets
  const heartbeatInterval = setInterval(() => {
    for (const room of rooms.values()) {
      for (const peer of room.values()) {
        if (!peer.isAlive) {
          peer.ws.terminate();
          continue;
        }
        peer.isAlive = false;
        peer.ws.ping();
      }
    }
  }, 30000);

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  server.listen(PORT, HOST, () => {
    console.log(`[HomeEye] Unified server listening at http://${HOST}:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('[HomeEye] Fatal startup error:', err);
  process.exit(1);
});
