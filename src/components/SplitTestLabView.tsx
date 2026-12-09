import React, { useMemo } from 'react';
import { SplitSquareHorizontal, ArrowLeft } from 'lucide-react';
import type { ActiveCameraInfo, CaptureEventItem, DeviceItem } from '../types/homeeye';
import CameraBroadcastView from './CameraBroadcastView';
import ViewerMonitorView from './ViewerMonitorView';

interface SplitTestLabViewProps {
  token: string;
  currentDeviceId: string;
  devices: DeviceItem[];
  activeCameras: ActiveCameraInfo[];
  events: CaptureEventItem[];
  onRecordEvent: (event: CaptureEventItem) => void;
  onBack: () => void;
  onToast?: (message: string, type?: 'info' | 'success' | 'error') => void;
}

export default function SplitTestLabView({
  token,
  currentDeviceId,
  devices,
  activeCameras,
  events,
  onRecordEvent,
  onBack,
  onToast,
}: SplitTestLabViewProps) {
  const labCamId = useMemo(() => `sim-cam-${currentDeviceId.slice(0, 8)}`, [currentDeviceId]);
  const labViewerId = useMemo(() => `sim-viewer-${currentDeviceId.slice(0, 8)}`, [currentDeviceId]);

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="p-4 rounded-xl bg-[#111827] border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
            <SplitSquareHorizontal className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              1기기 셀프 테스트 랩 (실시간 WebRTC 루프백)
            </h2>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              좌측 카메라 송출과 우측 뷰어 관제가 실제 서버 <span className="font-mono text-slate-300">/signaling</span> WebSocket과 WebRTC PeerConnection을 거쳐 실시간 연결됩니다. 좌측에서 <span className="text-amber-300 font-medium">움직임 이벤트 발생</span>을 눌러 우측 감지 로그와 스냅샷·녹화를 바로 검증해 보세요.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onBack}
          className="px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer self-start md:self-center"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          대시보드로
        </button>
      </div>

      {/* Side-by-Side Split Stage */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        <section className="p-5 rounded-xl bg-[#0D1322] border border-slate-800">
          <div className="mb-3 text-xs font-medium text-blue-400">
            01. 송출 측 (카메라 기기)
          </div>
          <CameraBroadcastView
            token={token}
            deviceId={labCamId}
            deviceName="테스트 거실 카메라"
            initialSourceMode="simulation"
            initialSceneId="living-room"
            compact
            onToast={onToast}
          />
        </section>

        <section className="p-5 rounded-xl bg-[#0D1322] border border-slate-800">
          <div className="mb-3 text-xs font-medium text-emerald-400">
            02. 수신 측 (관제 뷰어 기기)
          </div>
          <ViewerMonitorView
            token={token}
            deviceId={labViewerId}
            deviceName="테스트 관제 뷰어"
            devices={devices}
            activeCameras={activeCameras}
            targetCameraId={labCamId}
            events={events}
            compact
            onRecordEvent={onRecordEvent}
            onToast={onToast}
          />
        </section>
      </div>
    </div>
  );
}
