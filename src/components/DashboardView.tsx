import React, { useMemo, useState } from 'react';
import {
  Video,
  Monitor,
  Plus,
  Search,
  Pencil,
  Trash2,
  Check,
  X,
  Play,
  Radio,
  SplitSquareHorizontal,
  RefreshCw,
} from 'lucide-react';
import type { AppView, CaptureEventItem, DeviceItem, DeviceRole } from '../types/homeeye';
import { formatTimeShort } from '../utils/device';

interface DashboardViewProps {
  devices: DeviceItem[];
  currentDeviceId: string;
  isLoading: boolean;
  events: CaptureEventItem[];
  onRefresh: () => void;
  onNavigate: (view: AppView, targetCameraId?: string) => void;
  onRegisterDevice: (deviceId: string, deviceName: string, role: DeviceRole) => Promise<boolean>;
  onRenameDevice: (deviceId: string, newName: string) => Promise<boolean>;
  onDeleteDevice: (deviceId: string) => Promise<boolean>;
}

export default function DashboardView({
  devices,
  currentDeviceId,
  isLoading,
  events,
  onRefresh,
  onNavigate,
  onRegisterDevice,
  onRenameDevice,
  onDeleteDevice,
}: DashboardViewProps) {
  const [roleFilter, setRoleFilter] = useState<'ALL' | DeviceRole>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Inline viewer registration panel (replaces window.prompt from original index.js)
  const [showViewerRegister, setShowViewerRegister] = useState(false);
  const [viewerDeviceName, setViewerDeviceName] = useState('내 관제 뷰어');
  const [isRegisteringViewer, setIsRegisteringViewer] = useState(false);

  // Inline rename & delete state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyDeviceId, setBusyDeviceId] = useState<string | null>(null);

  const stats = useMemo(() => {
    const cameras = devices.filter((d) => d.deviceRole === 'CAMERA');
    const streaming = cameras.filter((d) => d.status === 'STREAMING');
    const online = devices.filter((d) => d.status === 'ONLINE' || d.status === 'STREAMING');
    const motionEvents = events.filter((e) => e.type === 'MOTION');
    return {
      total: devices.length,
      cameraCount: cameras.length,
      streamingCount: streaming.length,
      onlineCount: online.length,
      motionCount: motionEvents.length,
    };
  }, [devices, events]);

  const filteredDevices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return devices.filter((d) => {
      if (roleFilter !== 'ALL' && d.deviceRole !== roleFilter) return false;
      if (q && !d.deviceName.toLowerCase().includes(q) && !d.deviceId.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [devices, roleFilter, searchQuery]);

  const currentDevice = useMemo(
    () => devices.find((d) => d.deviceId === currentDeviceId),
    [devices, currentDeviceId],
  );

  const handleQuickRegisterViewer = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = viewerDeviceName.trim() || '내 관제 뷰어';
    setIsRegisteringViewer(true);
    const ok = await onRegisterDevice(currentDeviceId, trimmed, 'MONITOR');
    setIsRegisteringViewer(false);
    if (ok) {
      setShowViewerRegister(false);
      onNavigate('viewer');
    }
  };

  const handleSaveRename = async (deviceId: string) => {
    const trimmed = editingName.trim();
    if (!trimmed) return;
    setBusyDeviceId(deviceId);
    const ok = await onRenameDevice(deviceId, trimmed);
    setBusyDeviceId(null);
    if (ok) {
      setEditingId(null);
      setEditingName('');
    }
  };

  const handleConfirmDelete = async (deviceId: string) => {
    setBusyDeviceId(deviceId);
    await onDeleteDevice(deviceId);
    setBusyDeviceId(null);
    setConfirmDeleteId(null);
  };

  return (
    <div className="space-y-8">
      {/* KPI Summary Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 border border-slate-800 rounded-xl bg-[#111827] divide-y lg:divide-y-0 divide-x divide-slate-800">
        <div className="p-5">
          <div className="text-xs text-slate-400">전체 등록 기기</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold text-slate-50 tabular-nums">
              {stats.total}
            </span>
            <span className="text-xs text-slate-500">대</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            카메라 {stats.cameraCount} · 뷰어 {stats.total - stats.cameraCount}
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs text-slate-400">실시간 송출 카메라</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold text-emerald-400 tabular-nums">
              {stats.streamingCount}
            </span>
            <span className="text-xs text-slate-500">채널</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            WebSocket 시그널링 동기화
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs text-slate-400">현재 온라인 기기</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold text-blue-400 tabular-nums">
              {stats.onlineCount}
            </span>
            <span className="text-xs text-slate-500">대</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            실시간 접속 세션 기준
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs text-slate-400">세션 움직임 감지</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold text-amber-400 tabular-nums">
              {stats.motionCount}
            </span>
            <span className="text-xs text-slate-500">건</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            스냅샷·녹화 누적 {events.length}건
          </div>
        </div>
      </section>

      {/* Primary Role Selection & Single-Device Self-Test Strip */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">현재 기기 빠른 시작</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {currentDevice
                ? `현재 기기는 "${currentDevice.deviceName}" (${currentDevice.deviceRole === 'CAMERA' ? '카메라' : '뷰어'})로 등록되어 있습니다.`
                : '이 브라우저 기기의 역할을 선택해 바로 CCTV 송출 또는 모니터링을 시작하세요.'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Register as Camera */}
          <button
            type="button"
            onClick={() => onNavigate('add-camera')}
            className="group text-left p-5 rounded-xl bg-[#111827] hover:bg-[#161F31] border border-slate-800 hover:border-blue-500/50 transition-colors cursor-pointer flex flex-col justify-between gap-4"
          >
            <div className="flex items-center justify-between">
              <div className="w-10 h-10 rounded-lg bg-blue-600/15 border border-blue-500/25 flex items-center justify-center text-blue-400">
                <Video className="w-5 h-5" />
              </div>
              <Plus className="w-4 h-4 text-slate-500 group-hover:text-blue-400 transition-colors" />
            </div>
            <div>
              <div className="font-display text-sm font-semibold text-slate-100">
                현재 기기를 카메라로 등록
              </div>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                웹캠 또는 시뮬레이션 피드로 영상을 송출하는 CCTV 기기로 설정합니다.
              </p>
            </div>
          </button>

          {/* Register as Viewer */}
          <button
            type="button"
            onClick={() => {
              setViewerDeviceName(currentDevice?.deviceName || '내 관제 뷰어');
              setShowViewerRegister((prev) => !prev);
            }}
            className="group text-left p-5 rounded-xl bg-[#111827] hover:bg-[#161F31] border border-slate-800 hover:border-emerald-500/50 transition-colors cursor-pointer flex flex-col justify-between gap-4"
          >
            <div className="flex items-center justify-between">
              <div className="w-10 h-10 rounded-lg bg-emerald-600/15 border border-emerald-500/25 flex items-center justify-center text-emerald-400">
                <Monitor className="w-5 h-5" />
              </div>
              <Play className="w-4 h-4 text-slate-500 group-hover:text-emerald-400 transition-colors" />
            </div>
            <div>
              <div className="font-display text-sm font-semibold text-slate-100">
                현재 기기를 뷰어로 등록
              </div>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                등록된 CCTV 화면을 실시간 확인하고 양방향 음성·녹화·움직임 감지를 수행합니다.
              </p>
            </div>
          </button>

          {/* 1-Device Split Self-Test */}
          <button
            type="button"
            onClick={() => onNavigate('split-test')}
            className="group text-left p-5 rounded-xl bg-[#111827] hover:bg-[#161F31] border border-slate-800 hover:border-amber-500/50 transition-colors cursor-pointer flex flex-col justify-between gap-4"
          >
            <div className="flex items-center justify-between">
              <div className="w-10 h-10 rounded-lg bg-amber-500/15 border border-amber-500/25 flex items-center justify-center text-amber-400">
                <SplitSquareHorizontal className="w-5 h-5" />
              </div>
              <Radio className="w-4 h-4 text-slate-500 group-hover:text-amber-400 transition-colors" />
            </div>
            <div>
              <div className="font-display text-sm font-semibold text-slate-100">
                1기기 셀프 테스트 랩
              </div>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                보조 기기 없이 한 화면에서 카메라 송출과 뷰어 수신을 동시에 연결·테스트합니다.
              </p>
            </div>
          </button>
        </div>

        {/* Inline Viewer Registration Drawer */}
        {showViewerRegister && (
          <form
            onSubmit={handleQuickRegisterViewer}
            className="p-4 rounded-xl bg-[#161F31] border border-slate-700/80 flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
          >
            <div className="flex-1">
              <label htmlFor="viewer-name-input" className="block text-xs font-medium text-slate-300 mb-1.5">
                뷰어 기기 이름
              </label>
              <input
                id="viewer-name-input"
                type="text"
                value={viewerDeviceName}
                onChange={(e) => setViewerDeviceName(e.target.value)}
                placeholder="예: 내 노트북 뷰어, 안방 태블릿"
                className="w-full px-3.5 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={isRegisteringViewer}
                className="px-4 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                {isRegisteringViewer ? '등록 중...' : '뷰어 등록 후 접속'}
              </button>
              <button
                type="button"
                onClick={() => setShowViewerRegister(false)}
                className="px-3 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                취소
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Connected Devices Management Table */}
      <section className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">연결된 나의 기기 목록</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              각 카메라의 실시간 송출 상태를 확인하고 원하는 카메라에 직접 접속할 수 있습니다.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Search */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="기기 이름 검색"
                className="pl-8 pr-3 py-1.5 text-xs bg-[#111827] border border-slate-800 rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 w-44"
              />
            </div>

            {/* Segmented Filter */}
            <div className="flex items-center p-0.5 bg-[#111827] border border-slate-800 rounded-lg">
              {(
                [
                  { id: 'ALL', label: '전체' },
                  { id: 'CAMERA', label: '카메라' },
                  { id: 'MONITOR', label: '뷰어' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRoleFilter(tab.id)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    roleFilter === tab.id
                      ? 'bg-slate-800 text-slate-50'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onRefresh}
              title="기기 상태 새로고침"
              className="p-2 rounded-lg bg-[#111827] hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Device Table */}
        <div className="border border-slate-800 rounded-xl bg-[#111827] overflow-hidden">
          {isLoading ? (
            <div className="divide-y divide-slate-800">
              {[1, 2, 3].map((row) => (
                <div key={row} className="px-5 py-4 flex items-center justify-between gap-4 animate-pulse">
                  <div className="space-y-2">
                    <div className="h-4 w-44 bg-slate-800 rounded" />
                    <div className="h-3 w-64 bg-slate-800/70 rounded" />
                  </div>
                  <div className="h-8 w-24 bg-slate-800 rounded-lg" />
                </div>
              ))}
            </div>
          ) : filteredDevices.length === 0 ? (
            <div className="px-6 py-12 text-center space-y-3">
              <div className="text-sm font-medium text-slate-200">
                {devices.length === 0
                  ? '아직 등록된 기기가 없습니다.'
                  : '검색 조건과 일치하는 기기가 없습니다.'}
              </div>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                {devices.length === 0
                  ? '현재 기기를 카메라 또는 뷰어로 등록하거나, 1기기 셀프 테스트 랩에서 바로 스트리밍을 체험해 보세요.'
                  : '필터 조건이나 검색어를 초기화하면 전체 등록 기기를 볼 수 있습니다.'}
              </p>
              <div className="pt-2 flex items-center justify-center gap-2.5">
                {devices.length === 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => onNavigate('add-camera')}
                      className="px-4 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors cursor-pointer"
                    >
                      첫 카메라 등록하기
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('split-test')}
                      className="px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition-colors cursor-pointer"
                    >
                      1기기 셀프 테스트 열기
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setRoleFilter('ALL');
                      setSearchQuery('');
                    }}
                    className="px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition-colors cursor-pointer"
                  >
                    필터 초기화
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="divide-y divide-slate-800">
              {filteredDevices.map((device) => {
                const isCurrent = device.deviceId === currentDeviceId;
                const isEditing = editingId === device.deviceId;
                const isConfirmDelete = confirmDeleteId === device.deviceId;
                const isBusy = busyDeviceId === device.deviceId;

                return (
                  <div
                    key={device.deviceId}
                    className="px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-[#161F31]/60 transition-colors"
                  >
                    {/* Left Info */}
                    <div className="flex items-start gap-3.5 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                          device.deviceRole === 'CAMERA'
                            ? 'bg-blue-600/10 border-blue-500/25 text-blue-400'
                            : 'bg-slate-800/80 border-slate-700 text-slate-300'
                        }`}
                      >
                        {device.deviceRole === 'CAMERA' ? (
                          <Video className="w-4 h-4" />
                        ) : (
                          <Monitor className="w-4 h-4" />
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        {isEditing ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={editingName}
                              onChange={(e) => setEditingName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSaveRename(device.deviceId);
                                if (e.key === 'Escape') setEditingId(null);
                              }}
                              autoFocus
                              className="px-2.5 py-1 text-sm bg-[#090D16] border border-blue-500 rounded text-slate-100 focus:outline-none w-52"
                            />
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleSaveRename(device.deviceId)}
                              aria-label="이름 저장"
                              className="p-1.5 rounded bg-blue-600 hover:bg-blue-500 text-white cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              aria-label="수정 취소"
                              className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold text-slate-100 truncate">
                              {device.deviceName}
                            </span>
                            {isCurrent && (
                              <span className="text-xs font-medium text-blue-400">
                                (현재 기기)
                              </span>
                            )}
                          </div>
                        )}

                        {/* Clean Unboxed Metadata */}
                        <div className="mt-1 flex items-center flex-wrap gap-x-2 gap-y-1 text-xs text-slate-400">
                          <span>{device.deviceRole === 'CAMERA' ? '카메라' : '뷰어'}</span>
                          <span aria-hidden="true" className="text-slate-700">·</span>
                          <span className="inline-flex items-center gap-1.5 font-medium">
                            {device.status === 'STREAMING' ? (
                              <>
                                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                                <span className="text-emerald-400">실시간 송출 중</span>
                              </>
                            ) : device.status === 'ONLINE' ? (
                              <span className="text-blue-400">온라인</span>
                            ) : (
                              <span className="text-slate-500">오프라인</span>
                            )}
                          </span>
                          <span aria-hidden="true" className="text-slate-700">·</span>
                          <span className="font-mono tabular-nums text-slate-500">
                            최근 확인 {formatTimeShort(device.lastSeenAt)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Right Actions */}
                    <div className="flex items-center gap-2 shrink-0">
                      {device.deviceRole === 'CAMERA' && !isCurrent && (
                        <button
                          type="button"
                          onClick={() => onNavigate('viewer', device.deviceId)}
                          className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                            device.status === 'STREAMING'
                              ? 'bg-blue-600 hover:bg-blue-500 text-white'
                              : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
                          }`}
                        >
                          {device.status === 'STREAMING' ? '라이브 보기' : 'CCTV 접속'}
                        </button>
                      )}

                      {device.deviceRole === 'CAMERA' && isCurrent && (
                        <button
                          type="button"
                          onClick={() => onNavigate('camera')}
                          className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap cursor-pointer"
                        >
                          카메라 송출
                        </button>
                      )}

                      {!isEditing && !isConfirmDelete && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(device.deviceId);
                              setEditingName(device.deviceName);
                              setConfirmDeleteId(null);
                            }}
                            title="기기 이름 수정"
                            aria-label={`${device.deviceName} 이름 수정`}
                            className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(device.deviceId);
                              setEditingId(null);
                            }}
                            title="기기 삭제"
                            aria-label={`${device.deviceName} 삭제`}
                            className="p-2 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-950/40 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}

                      {isConfirmDelete && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleConfirmDelete(device.deviceId)}
                            className="px-2.5 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-500 text-white rounded-md cursor-pointer whitespace-nowrap"
                          >
                            삭제 확인
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2.5 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-md cursor-pointer whitespace-nowrap"
                          >
                            취소
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
