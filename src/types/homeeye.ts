export type DeviceRole = 'CAMERA' | 'MONITOR';

export type DeviceStatus = 'STREAMING' | 'ONLINE' | 'OFFLINE';

export interface UserProfile {
  email: string;
  nickname: string;
  role: 'USER' | 'ADMIN';
}

export interface DeviceItem {
  deviceId: string;
  deviceName: string;
  deviceRole: DeviceRole;
  status: DeviceStatus;
  activeViewers: number;
  lastSeenAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ActiveCameraInfo {
  deviceId: string;
  deviceName: string;
  socketId: string;
}

export type AppView = 'dashboard' | 'add-camera' | 'camera' | 'viewer' | 'split-test';

export type SimulationSceneId = 'living-room' | 'front-entrance' | 'home-studio';

export interface SimulationScene {
  id: SimulationSceneId;
  label: string;
  locationCode: string;
  imageUrl: string;
}

export type CaptureEventType = 'MOTION' | 'SNAPSHOT' | 'RECORDING';

export interface CaptureEventItem {
  id: string;
  cameraDeviceId: string;
  cameraName: string;
  type: CaptureEventType;
  timestamp: string;
  motionScore?: number;
  thumbnailDataUrl?: string;
  downloadUrl?: string;
  durationSec?: number;
}

export type MotionSensitivity = 'low' | 'medium' | 'high';
