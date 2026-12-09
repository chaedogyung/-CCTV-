import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  PlusCircle,
  Video,
  Monitor,
  SplitSquareHorizontal,
  LogOut,
  Menu,
  X,
  CheckCircle2,
  AlertCircle,
  Info,
} from 'lucide-react';
import type {
  ActiveCameraInfo,
  AppView,
  CaptureEventItem,
  DeviceItem,
  DeviceRole,
  SimulationSceneId,
  UserProfile,
} from './types/homeeye';
import { createSignalingUrl, getOrCreateDeviceId } from './utils/device';
import AuthScreen from './components/AuthScreen';
import DashboardView from './components/DashboardView';
import AddCameraView from './components/AddCameraView';
import CameraBroadcastView from './components/CameraBroadcastView';
import ViewerMonitorView from './components/ViewerMonitorView';
import SplitTestLabView from './components/SplitTestLabView';

interface ToastMessage {
  id: number;
  text: string;
  type: 'info' | 'success' | 'error';
}

export default function App() {
  // Security: JWT token is strictly kept in React memory (never persisted in localStorage)
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);

  const currentDeviceId = useMemo(() => getOrCreateDeviceId(), []);
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [activeCameras, setActiveCameras] = useState<ActiveCameraInfo[]>([]);
  const [isLoadingDevices, setIsLoadingDevices] = useState(false);
  const [presenceConnected, setPresenceConnected] = useState(false);

  const [activeView, setActiveView] = useState<AppView>('dashboard');
  const [selectedCameraId, setSelectedCameraId] = useState<string | null>(null);
  const [cameraConfig, setCameraConfig] = useState<{
    deviceName: string;
    sourceMode: 'webcam' | 'simulation';
    sceneId: SimulationSceneId;
  }>({
    deviceName: '거실 메인 CCTV',
    sourceMode: 'webcam',
    sceneId: 'living-room',
  });

  const [events, setEvents] = useState<CaptureEventItem[]>([]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const presenceWsRef = useRef<WebSocket | null>(null);
  const presenceReconnectRef = useRef<number | null>(null);

  const showToast = useCallback((text: string, type: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-2), { id, text, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const fetchDevices = useCallback(async () => {
    if (!token) return;
    setIsLoadingDevices(true);
    try {
      const res = await fetch('/api/devices', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        setToken(null);
        setUser(null);
        showToast('세션이 만료되었습니다. 다시 로그인해 주세요.', 'error');
        return;
      }
      if (res.ok) {
        const list = (await res.json()) as DeviceItem[];
        setDevices(list);
      }
    } catch {
      showToast('기기 목록을 불러오지 못했습니다.', 'error');
    } finally {
      setIsLoadingDevices(false);
    }
  }, [showToast, token]);

  // Load devices & maintain real-time WebSocket presence sync when signed in
  useEffect(() => {
    if (!token) {
      presenceWsRef.current?.close();
      presenceWsRef.current = null;
      setPresenceConnected(false);
      setDevices([]);
      setActiveCameras([]);
      return;
    }

    fetchDevices();
    let active = true;

    const connectPresence = () => {
      if (!active || !token) return;
      const url = createSignalingUrl({
        token,
        deviceId: currentDeviceId,
        role: 'DASHBOARD',
        deviceName: user?.nickname || '대시보드',
      });
      const ws = new WebSocket(url);
      presenceWsRef.current = ws;

      ws.onopen = () => {
        setPresenceConnected(true);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'presence:update') {
            if (Array.isArray(msg.devices)) {
              setDevices(msg.devices as DeviceItem[]);
            }
            if (Array.isArray(msg.activeCameras)) {
              setActiveCameras(msg.activeCameras as ActiveCameraInfo[]);
            }
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        setPresenceConnected(false);
        if (active) {
          presenceReconnectRef.current = window.setTimeout(connectPresence, 3000);
        }
      };
    };

    connectPresence();

    return () => {
      active = false;
      if (presenceReconnectRef.current) {
        window.clearTimeout(presenceReconnectRef.current);
      }
      presenceWsRef.current?.close();
    };
  }, [currentDeviceId, fetchDevices, token, user?.nickname]);

  const handleAuthSuccess = (nextToken: string, nextUser: UserProfile) => {
    setToken(nextToken);
    setUser(nextUser);
    setActiveView('dashboard');
    showToast(`${nextUser.nickname}님, HomeEye 관제 센터에 오신 것을 환영합니다.`, 'success');
  };

  const handleLogout = () => {
    presenceWsRef.current?.close();
    setToken(null);
    setUser(null);
    setDevices([]);
    setEvents([]);
    setActiveView('dashboard');
    showToast('안전하게 로그아웃되었습니다.', 'info');
  };

  const handleRegisterDevice = async (
    deviceId: string,
    deviceName: string,
    deviceRole: DeviceRole,
  ): Promise<boolean> => {
    if (!token) return false;
    try {
      const res = await fetch('/api/devices', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ deviceId, deviceName, deviceRole }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (Array.isArray(data.devices)) {
          setDevices(data.devices as DeviceItem[]);
        } else {
          fetchDevices();
        }
        showToast(`"${deviceName}" 기기가 등록되었습니다.`, 'success');
        return true;
      }
      showToast(data?.message || '기기 등록에 실패했습니다.', 'error');
      return false;
    } catch {
      showToast('서버 연결에 실패했습니다.', 'error');
      return false;
    }
  };

  const handleRenameDevice = async (deviceId: string, newName: string): Promise<boolean> => {
    if (!token) return false;
    try {
      const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ deviceName: newName }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (Array.isArray(data.devices)) {
          setDevices(data.devices as DeviceItem[]);
        }
        showToast('기기 이름을 변경했습니다.', 'success');
        return true;
      }
      showToast(data?.message || '기기 이름 변경에 실패했습니다.', 'error');
      return false;
    } catch {
      showToast('서버 연결에 실패했습니다.', 'error');
      return false;
    }
  };

  const handleDeleteDevice = async (deviceId: string): Promise<boolean> => {
    if (!token) return false;
    try {
      const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (Array.isArray(data.devices)) {
          setDevices(data.devices as DeviceItem[]);
        }
        showToast('기기를 목록에서 삭제했습니다.', 'info');
        return true;
      }
      showToast(data?.message || '기기 삭제에 실패했습니다.', 'error');
      return false;
    } catch {
      showToast('서버 연결에 실패했습니다.', 'error');
      return false;
    }
  };

  const handleRecordEvent = useCallback((ev: CaptureEventItem) => {
    setEvents((prev) => [ev, ...prev].slice(0, 50));
  }, []);

  const handleNavigate = (view: AppView, targetCameraId?: string) => {
    if (typeof targetCameraId === 'string') {
      setSelectedCameraId(targetCameraId);
    } else if (view === 'viewer' && !selectedCameraId) {
      const streamingCam = devices.find((d) => d.deviceRole === 'CAMERA' && d.status === 'STREAMING');
      if (streamingCam) setSelectedCameraId(streamingCam.deviceId);
    }
    setActiveView(view);
    setMobileMenuOpen(false);
  };

  if (!token || !user) {
    return <AuthScreen onAuthSuccess={handleAuthSuccess} />;
  }

  const currentDevice = devices.find((d) => d.deviceId === currentDeviceId);
  const currentDeviceName = currentDevice?.deviceName || cameraConfig.deviceName;

  const navItems: Array<{ id: AppView; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'dashboard', label: '관제 대시보드', icon: LayoutDashboard },
    { id: 'add-camera', label: '카메라 등록', icon: PlusCircle },
    { id: 'camera', label: '카메라 송출', icon: Video },
    { id: 'viewer', label: 'CCTV 뷰어', icon: Monitor },
    { id: 'split-test', label: '1기기 테스트 랩', icon: SplitSquareHorizontal },
  ];

  const viewTitles: Record<AppView, string> = {
    dashboard: '관제 대시보드',
    'add-camera': '카메라 기기 등록',
    camera: '카메라 송출 모드',
    viewer: '실시간 CCTV 뷰어',
    'split-test': '1기기 셀프 테스트 랩',
  };

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100 flex">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-slate-800 bg-[#0B101B]">
        <div className="h-16 px-6 flex items-center gap-2.5 border-b border-slate-800/80">
          <div className="w-8 h-8 rounded-lg bg-blue-600/15 border border-blue-500/30 flex items-center justify-center text-blue-400">
            <Video className="w-4 h-4" />
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-slate-50 whitespace-nowrap">
            HomeEye
          </span>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`w-full px-3.5 py-2.5 rounded-lg text-sm font-medium flex items-center gap-3 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-blue-600/15 text-blue-300 border border-blue-500/30'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 border border-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Live WebSocket Signaling Sync Indicator + User Footer */}
        <div className="p-4 border-t border-slate-800/80 space-y-3">
          <div className="px-3 py-2 rounded-lg bg-[#111827] border border-slate-800 flex items-center justify-between text-xs">
            <span className="text-slate-400">시그널링 동기화</span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              {presenceConnected ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  <span className="text-emerald-400">연결됨</span>
                </>
              ) : (
                <span className="text-slate-500">재연결 중</span>
              )}
            </span>
          </div>

          <div className="px-2 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-100 truncate">{user.nickname}</div>
              <div className="text-[11px] text-slate-500 truncate">{user.email}</div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              title="로그아웃"
              aria-label="로그아웃"
              className="p-2 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-950/30 transition-colors cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-64 max-w-[80vw] bg-[#0B101B] border-r border-slate-800 flex flex-col z-10">
            <div className="h-14 px-5 flex items-center justify-between border-b border-slate-800">
              <span className="font-display text-base font-bold text-slate-50">HomeEye</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    className={`w-full px-3.5 py-2.5 rounded-lg text-sm font-medium flex items-center gap-3 ${
                      active
                        ? 'bg-blue-600/15 text-blue-300 border border-blue-500/30'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-800 flex items-center justify-between">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-100 truncate">{user.nickname}</div>
                <div className="text-[11px] text-slate-500 truncate">{user.email}</div>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="p-2 text-slate-400 hover:text-red-400"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb on left, 1 primary action on right */}
        <header className="h-14 lg:h-16 px-5 lg:px-8 border-b border-slate-800/80 bg-[#090D16]/95 sticky top-0 z-20 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="메뉴 열기"
              className="lg:hidden p-1.5 -ml-1.5 text-slate-400 hover:text-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline whitespace-nowrap">HomeEye</span>
              <span className="text-slate-700 hidden sm:inline">/</span>
              <h1 className="font-display font-semibold text-slate-100 truncate">
                {viewTitles[activeView]}
              </h1>
            </div>
          </div>

          <div className="shrink-0">
            {activeView !== 'split-test' ? (
              <button
                type="button"
                onClick={() => handleNavigate('split-test')}
                className="px-3.5 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                1기기 셀프 테스트
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleNavigate('dashboard')}
                className="px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                대시보드 보기
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-5 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeView === 'dashboard' && (
            <DashboardView
              devices={devices}
              currentDeviceId={currentDeviceId}
              isLoading={isLoadingDevices}
              events={events}
              onRefresh={fetchDevices}
              onNavigate={handleNavigate}
              onRegisterDevice={handleRegisterDevice}
              onRenameDevice={handleRenameDevice}
              onDeleteDevice={handleDeleteDevice}
            />
          )}

          {activeView === 'add-camera' && (
            <AddCameraView
              devices={devices}
              currentDeviceId={currentDeviceId}
              onRegisterDevice={handleRegisterDevice}
              onStartCamera={(opts) => {
                setCameraConfig(opts);
                setActiveView('camera');
              }}
              onBack={() => setActiveView('dashboard')}
            />
          )}

          {activeView === 'camera' && (
            <div className="max-w-5xl">
              <CameraBroadcastView
                token={token}
                deviceId={currentDeviceId}
                deviceName={currentDeviceName}
                initialSourceMode={cameraConfig.sourceMode}
                initialSceneId={cameraConfig.sceneId}
                onStop={() => {
                  showToast('카메라 송출을 종료했습니다.', 'info');
                  setActiveView('dashboard');
                }}
                onToast={showToast}
              />
            </div>
          )}

          {activeView === 'viewer' && (
            <ViewerMonitorView
              token={token}
              deviceId={currentDeviceId}
              deviceName={currentDevice?.deviceName || '내 관제 뷰어'}
              devices={devices}
              activeCameras={activeCameras}
              targetCameraId={selectedCameraId}
              events={events}
              onSelectCamera={(camId) => setSelectedCameraId(camId || null)}
              onRecordEvent={handleRecordEvent}
              onDisconnect={() => {
                showToast('뷰어 연결을 종료했습니다.', 'info');
                setActiveView('dashboard');
              }}
              onToast={showToast}
            />
          )}

          {activeView === 'split-test' && (
            <SplitTestLabView
              token={token}
              currentDeviceId={currentDeviceId}
              devices={devices}
              activeCameras={activeCameras}
              events={events}
              onRecordEvent={handleRecordEvent}
              onBack={() => setActiveView('dashboard')}
              onToast={showToast}
            />
          )}
        </main>
      </div>

      {/* Toast Stack */}
      <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto px-4 py-3 rounded-lg border text-xs font-medium shadow-lg flex items-center gap-2.5 ${
              t.type === 'success'
                ? 'bg-[#111827] border-emerald-700/70 text-emerald-200'
                : t.type === 'error'
                  ? 'bg-[#111827] border-red-700/70 text-red-200'
                  : 'bg-[#111827] border-slate-700 text-slate-200'
            }`}
          >
            {t.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : t.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            ) : (
              <Info className="w-4 h-4 text-blue-400 shrink-0" />
            )}
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
