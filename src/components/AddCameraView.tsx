import React, { useMemo, useState } from 'react';
import { Video, Monitor, ArrowLeft, Camera, Sparkles } from 'lucide-react';
import type { DeviceItem, DeviceRole, SimulationSceneId } from '../types/homeeye';
import { SIMULATION_SCENES, formatTimeShort } from '../utils/device';

interface AddCameraViewProps {
  devices: DeviceItem[];
  currentDeviceId: string;
  onRegisterDevice: (deviceId: string, deviceName: string, role: DeviceRole) => Promise<boolean>;
  onStartCamera: (options: {
    deviceName: string;
    sourceMode: 'webcam' | 'simulation';
    sceneId: SimulationSceneId;
  }) => void;
  onBack: () => void;
}

export default function AddCameraView({
  devices,
  currentDeviceId,
  onRegisterDevice,
  onStartCamera,
  onBack,
}: AddCameraViewProps) {
  const existingCurrent = useMemo(
    () => devices.find((d) => d.deviceId === currentDeviceId),
    [devices, currentDeviceId],
  );

  const [deviceName, setDeviceName] = useState(
    existingCurrent?.deviceRole === 'CAMERA' ? existingCurrent.deviceName : '거실 메인 CCTV',
  );
  const [sourceMode, setSourceMode] = useState<'webcam' | 'simulation'>('webcam');
  const [sceneId, setSceneId] = useState<SimulationSceneId>('living-room');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const viewers = useMemo(
    () => devices.filter((d) => d.deviceRole === 'MONITOR'),
    [devices],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalName = deviceName.trim() || '새 카메라 기기';
    setIsSubmitting(true);
    const ok = await onRegisterDevice(currentDeviceId, finalName, 'CAMERA');
    setIsSubmitting(false);
    if (ok) {
      onStartCamera({
        deviceName: finalName,
        sourceMode,
        sceneId,
      });
    }
  };

  return (
    <div className="space-y-8 max-w-5xl">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-50">카메라 기기 등록</h2>
          <p className="text-xs text-slate-400 mt-1">
            현재 브라우저 기기를 CCTV 송출 카메라로 등록하고 즉시 스트리밍을 시작합니다.
          </p>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="px-3.5 py-2 text-xs font-medium bg-[#111827] hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          대시보드로
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Registration Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-6"
        >
          <div>
            <label htmlFor="camera-device-name" className="block text-xs font-medium text-slate-300 mb-2">
              카메라 설치 위치 / 기기 이름
            </label>
            <input
              id="camera-device-name"
              type="text"
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              placeholder="예: 거실 CCTV, 현관 입구 카메라, 아이방 캠"
              maxLength={60}
              className="w-full px-3.5 py-2.5 text-sm bg-[#090D16] border border-slate-700/80 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="space-y-2.5">
            <div className="text-xs font-medium text-slate-300">영상 입력 소스</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setSourceMode('webcam')}
                className={`p-4 rounded-lg border text-left transition-colors cursor-pointer ${
                  sourceMode === 'webcam'
                    ? 'bg-blue-600/15 border-blue-500 text-slate-100'
                    : 'bg-[#090D16] border-slate-800 text-slate-400 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Camera className="w-4 h-4 text-blue-400" />
                  <span>실제 웹캠 · 카메라</span>
                </div>
                <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                  기기에 연결된 카메라와 마이크로 HD 실시간 영상을 송출합니다.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setSourceMode('simulation')}
                className={`p-4 rounded-lg border text-left transition-colors cursor-pointer ${
                  sourceMode === 'simulation'
                    ? 'bg-blue-600/15 border-blue-500 text-slate-100'
                    : 'bg-[#090D16] border-slate-800 text-slate-400 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Sparkles className="w-4 h-4 text-amber-400" />
                  <span>가상 CCTV 피드</span>
                </div>
                <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                  카메라가 없는 환경에서도 가상 홈 CCTV 스트림을 WebRTC로 송출합니다.
                </p>
              </button>
            </div>
          </div>

          {sourceMode === 'simulation' && (
            <div className="space-y-2.5">
              <div className="text-xs font-medium text-slate-300">시뮬레이션 공간 선택</div>
              <div className="grid grid-cols-3 gap-3">
                {SIMULATION_SCENES.map((scene) => (
                  <button
                    key={scene.id}
                    type="button"
                    onClick={() => setSceneId(scene.id)}
                    className={`rounded-lg overflow-hidden border text-left transition-colors cursor-pointer ${
                      sceneId === scene.id
                        ? 'border-blue-500 ring-1 ring-blue-500/40'
                        : 'border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="aspect-video bg-slate-900 overflow-hidden">
                      <img
                        src={scene.imageUrl}
                        alt={scene.label}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="p-2 bg-[#090D16]">
                      <div className="text-xs font-medium text-slate-200 truncate">{scene.label}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onBack}
              className="px-4 py-2.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition-colors cursor-pointer"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2.5 text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Video className="w-4 h-4" />
              <span>{isSubmitting ? '등록 중...' : '기기 등록 및 송출 시작'}</span>
            </button>
          </div>
        </form>

        {/* Registered Viewers Panel (migrated & upgraded from add-camera.html) */}
        <section className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-xl p-6 space-y-4">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-100">현재 등록된 뷰어 목록</h3>
            <p className="text-xs text-slate-400 mt-1">
              이 카메라의 송출 화면을 확인할 수 있는 계정 내 뷰어 기기들입니다.
            </p>
          </div>

          {viewers.length === 0 ? (
            <div className="py-10 px-4 text-center border border-dashed border-slate-800 rounded-lg">
              <Monitor className="w-6 h-6 text-slate-600 mx-auto mb-2" />
              <div className="text-xs font-medium text-slate-300">등록된 뷰어 기기가 없습니다</div>
              <p className="text-[11px] text-slate-500 mt-1">
                다른 스마트폰이나 PC에서 같은 계정으로 로그인해 뷰어로 등록하세요.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {viewers.map((viewer) => (
                <div
                  key={viewer.deviceId}
                  className="p-3.5 rounded-lg bg-[#090D16] border border-slate-800 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-md bg-slate-800/80 border border-slate-700 flex items-center justify-center text-slate-300 shrink-0">
                      <Monitor className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-100 truncate">
                        {viewer.deviceName}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                        <span className={viewer.status === 'ONLINE' ? 'text-emerald-400' : 'text-slate-500'}>
                          {viewer.status === 'ONLINE' ? '온라인' : '오프라인'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{formatTimeShort(viewer.lastSeenAt)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
