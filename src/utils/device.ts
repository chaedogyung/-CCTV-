import type { SimulationScene } from '../types/homeeye';

const DEVICE_ID_STORAGE_KEY = 'homeeye_device_id';

export function getOrCreateDeviceId(): string {
  try {
    let existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (!existing) {
      existing =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
              const r = (Math.random() * 16) | 0;
              const v = c === 'x' ? r : (r & 0x3) | 0x8;
              return v.toString(16);
            });
      localStorage.setItem(DEVICE_ID_STORAGE_KEY, existing);
    }
    return existing;
  } catch {
    return `device-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    {
      urls: 'turn:openrelay.metered.ca:80',
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
  ],
};

export const SIMULATION_SCENES: SimulationScene[] = [
  {
    id: 'living-room',
    label: '거실 메인 뷰',
    locationCode: 'CAM-01 · LIVING ROOM',
    imageUrl: '/src/assets/images/cctv_living_room_1796797980615.jpg',
  },
  {
    id: 'front-entrance',
    label: '현관 입구 뷰',
    locationCode: 'CAM-02 · FRONT ENTRANCE',
    imageUrl: '/src/assets/images/cctv_front_entrance_1796797979954.jpg',
  },
  {
    id: 'home-studio',
    label: '서재 · 라운지 뷰',
    locationCode: 'CAM-03 · HOME STUDIO',
    imageUrl: '/src/assets/images/cctv_home_studio_1796797982928.jpg',
  },
];

export function createSignalingUrl(params: {
  token: string;
  deviceId: string;
  role: 'CAMERA' | 'MONITOR' | 'DASHBOARD';
  deviceName?: string;
}): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const search = new URLSearchParams({
    token: params.token,
    deviceId: params.deviceId,
    role: params.role,
  });
  if (params.deviceName) {
    search.set('deviceName', params.deviceName);
  }
  return `${protocol}//${window.location.host}/signaling?${search.toString()}`;
}

export function formatClock(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function formatTimeShort(iso: string | null): string {
  if (!iso) return '기록 없음';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '기록 없음';
  return d.toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
