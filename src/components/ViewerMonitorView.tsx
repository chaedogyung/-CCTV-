import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  PhoneOff,
  Camera as CameraIcon,
  Circle,
  Square,
  Activity,
  Volume2,
  VolumeX,
  Download,
  RefreshCw,
  Video,
  AlertTriangle,
} from 'lucide-react';
import type {
  ActiveCameraInfo,
  CaptureEventItem,
  DeviceItem,
  MotionSensitivity,
} from '../types/homeeye';
import {
  ICE_SERVERS,
  createSignalingUrl,
  formatDuration,
  formatTimeShort,
} from '../utils/device';
import {
  MOTION_THRESHOLDS,
  VideoMotionDetector,
  captureVideoSnapshot,
  playAlertChime,
} from '../utils/motionDetector';

interface ViewerMonitorViewProps {
  token: string;
  deviceId: string;
  deviceName: string;
  devices: DeviceItem[];
  activeCameras: ActiveCameraInfo[];
  targetCameraId: string | null;
  events: CaptureEventItem[];
  compact?: boolean;
  onSelectCamera?: (cameraId: string) => void;
  onRecordEvent: (event: CaptureEventItem) => void;
  onDisconnect?: () => void;
  onToast?: (message: string, type?: 'info' | 'success' | 'error') => void;
}

type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export default function ViewerMonitorView({
  token,
  deviceId,
  deviceName,
  devices,
  activeCameras,
  targetCameraId,
  events,
  compact = false,
  onSelectCamera,
  onRecordEvent,
  onDisconnect,
  onToast,
}: ViewerMonitorViewProps) {
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const localAudioStreamRef = useRef<MediaStream | null>(null);
  const cameraSocketIdRef = useRef<string | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const isUnmountedRef = useRef(false);

  // Recording refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordingStartRef = useRef<number>(0);

  // Motion detector ref
  const motionDetectorRef = useRef<VideoMotionDetector>(new VideoMotionDetector());

  const [connStatus, setConnStatus] = useState<ConnectionStatus>('connecting');
  const [connectedCameraName, setConnectedCameraName] = useState<string>('카메라 연결 대기 중');
  const [micActive, setMicActive] = useState(false);
  const [remoteMuted, setRemoteMuted] = useState(false);

  // Recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);

  // Motion detection state
  const [motionEnabled, setMotionEnabled] = useState(true);
  const [sensitivity, setSensitivity] = useState<MotionSensitivity>('medium');
  const [soundAlertEnabled, setSoundAlertEnabled] = useState(false);
  const [liveMotionScore, setLiveMotionScore] = useState(0);
  const [motionAlertActive, setMotionAlertActive] = useState(false);

  const cameraOptions = useMemo(() => {
    const map = new Map<string, { deviceId: string; deviceName: string; isStreaming: boolean }>();
    for (const d of devices) {
      if (d.deviceRole === 'CAMERA') {
        map.set(d.deviceId, {
          deviceId: d.deviceId,
          deviceName: d.deviceName,
          isStreaming: d.status === 'STREAMING',
        });
      }
    }
    for (const ac of activeCameras) {
      const existing = map.get(ac.deviceId);
      map.set(ac.deviceId, {
        deviceId: ac.deviceId,
        deviceName: existing?.deviceName || ac.deviceName,
        isStreaming: true,
      });
    }
    return Array.from(map.values());
  }, [devices, activeCameras]);

  const resolvedCameraName = useMemo(() => {
    if (targetCameraId) {
      const match = cameraOptions.find((c) => c.deviceId === targetCameraId);
      if (match) return match.deviceName;
    }
    return connectedCameraName;
  }, [cameraOptions, connectedCameraName, targetCameraId]);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  }, []);

  const cleanupPeer = useCallback(() => {
    stopRecording();
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    if (localAudioStreamRef.current) {
      localAudioStreamRef.current.getTracks().forEach((t) => t.stop());
      localAudioStreamRef.current = null;
    }
    setMicActive(false);
    remoteStreamRef.current = null;
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }
    motionDetectorRef.current.reset();
    cameraSocketIdRef.current = null;
  }, [stopRecording]);

  const initPeerConnection = useCallback(() => {
    if (pcRef.current) {
      pcRef.current.close();
    }

    const pc = new RTCPeerConnection(ICE_SERVERS);
    pcRef.current = pc;

    pc.ontrack = (event) => {
      const stream = event.streams[0];
      if (!stream) return;
      remoteStreamRef.current = stream;
      if (remoteVideoRef.current && remoteVideoRef.current.srcObject !== stream) {
        remoteVideoRef.current.srcObject = stream;
        remoteVideoRef.current.play().catch(() => {});
      }
      setConnStatus('connected');
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'candidate',
            targetSocketId: cameraSocketIdRef.current || undefined,
            targetDeviceId: targetCameraId || undefined,
            candidate: event.candidate,
          }),
        );
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        setConnStatus('connected');
      } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
        setConnStatus('disconnected');
        stopRecording();
      }
    };

    return pc;
  }, [stopRecording, targetCameraId]);

  const sendViewerReady = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'viewer_ready',
          targetDeviceId: targetCameraId || undefined,
        }),
      );
    }
  }, [targetCameraId]);

  const connectSignaling = useCallback(() => {
    if (isUnmountedRef.current) return;
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    cleanupPeer();
    setConnStatus('connecting');

    const url = createSignalingUrl({
      token,
      deviceId,
      role: 'MONITOR',
      deviceName,
    });
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      sendViewerReady();
    };

    ws.onmessage = async (event) => {
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }

      const type = String(message.type || '');
      const fromSocketId = typeof message.fromSocketId === 'string' ? message.fromSocketId : '';
      const fromDeviceId = typeof message.fromDeviceId === 'string' ? message.fromDeviceId : '';
      const fromDeviceName = typeof message.fromDeviceName === 'string' ? message.fromDeviceName : '';

      if (type === 'camera_ready') {
        if (!targetCameraId || fromDeviceId === targetCameraId) {
          if (fromDeviceName) setConnectedCameraName(fromDeviceName);
          sendViewerReady();
        }
      } else if (type === 'offer' && message.sdp) {
        if (targetCameraId && fromDeviceId && fromDeviceId !== targetCameraId) {
          return;
        }
        cameraSocketIdRef.current = fromSocketId || null;
        if (fromDeviceName) setConnectedCameraName(fromDeviceName);

        const pc = pcRef.current || initPeerConnection();
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(message.sdp as RTCSessionDescriptionInit));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          ws.send(
            JSON.stringify({
              type: 'answer',
              targetSocketId: fromSocketId || undefined,
              targetDeviceId: fromDeviceId || targetCameraId || undefined,
              sdp: pc.localDescription,
            }),
          );
        } catch (err) {
          console.error('[Viewer] Failed to handle offer:', err);
        }
      } else if (type === 'answer' && message.sdp) {
        if (pcRef.current) {
          try {
            await pcRef.current.setRemoteDescription(
              new RTCSessionDescription(message.sdp as RTCSessionDescriptionInit),
            );
          } catch (err) {
            console.error('[Viewer] Failed to handle answer:', err);
          }
        }
      } else if (type === 'candidate' && message.candidate) {
        if (pcRef.current) {
          try {
            await pcRef.current.addIceCandidate(
              new RTCIceCandidate(message.candidate as RTCIceCandidateInit),
            );
          } catch (err) {
            console.error('[Viewer] Failed to add ICE candidate:', err);
          }
        }
      } else if (
        (type === 'camera_stopped' || type === 'peer_disconnected') &&
        ((cameraSocketIdRef.current && fromSocketId === cameraSocketIdRef.current) ||
          (targetCameraId && fromDeviceId === targetCameraId))
      ) {
        cleanupPeer();
        setConnStatus('disconnected');
      }
    };

    ws.onclose = () => {
      if (!isUnmountedRef.current) {
        setConnStatus('disconnected');
        reconnectTimerRef.current = window.setTimeout(() => {
          connectSignaling();
        }, 3000);
      }
    };
  }, [cleanupPeer, deviceId, deviceName, initPeerConnection, sendViewerReady, targetCameraId, token]);

  // Connect signaling when targetCameraId changes
  useEffect(() => {
    isUnmountedRef.current = false;
    connectSignaling();

    return () => {
      isUnmountedRef.current = true;
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
      cleanupPeer();
    };
  }, [connectSignaling, cleanupPeer]);

  // Recording elapsed timer
  useEffect(() => {
    if (!isRecording) {
      setRecordingSec(0);
      return;
    }
    const id = window.setInterval(() => {
      setRecordingSec(Math.max(0, Math.floor((Date.now() - recordingStartRef.current) / 1000)));
    }, 500);
    return () => window.clearInterval(id);
  }, [isRecording]);

  // Real-time Motion Detection loop
  useEffect(() => {
    if (!motionEnabled || connStatus !== 'connected') {
      setLiveMotionScore(0);
      return;
    }

    const intervalId = window.setInterval(() => {
      const video = remoteVideoRef.current;
      if (!video) return;
      const result = motionDetectorRef.current.analyze(video, sensitivity);
      if (!result) return;
      setLiveMotionScore(result.score);

      if (result.triggered) {
        setMotionAlertActive(true);
        window.setTimeout(() => setMotionAlertActive(false), 3200);
        if (soundAlertEnabled) {
          playAlertChime();
        }
        const thumb = captureVideoSnapshot(video) || undefined;
        onRecordEvent({
          id: `motion-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          cameraDeviceId: targetCameraId || 'active-camera',
          cameraName: resolvedCameraName,
          type: 'MOTION',
          timestamp: new Date().toISOString(),
          motionScore: result.score,
          thumbnailDataUrl: thumb,
        });
      }
    }, 400);

    return () => window.clearInterval(intervalId);
  }, [
    connStatus,
    motionEnabled,
    onRecordEvent,
    resolvedCameraName,
    sensitivity,
    soundAlertEnabled,
    targetCameraId,
  ]);

  // Two-way Audio Talkback
  const handleToggleMic = async () => {
    const pc = pcRef.current;
    if (!pc || connStatus !== 'connected') return;

    if (!localAudioStreamRef.current) {
      try {
        const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        localAudioStreamRef.current = audioStream;
        const audioTrack = audioStream.getAudioTracks()[0];
        if (audioTrack) {
          pc.addTrack(audioTrack, audioStream);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(
              JSON.stringify({
                type: 'offer',
                targetSocketId: cameraSocketIdRef.current || undefined,
                targetDeviceId: targetCameraId || undefined,
                sdp: pc.localDescription,
              }),
            );
          }
          setMicActive(true);
          onToast?.('양방향 음성 마이크가 활성화되었습니다.', 'success');
        }
      } catch {
        onToast?.('마이크 권한을 허용해야 양방향 음성을 사용할 수 있습니다.', 'error');
      }
    } else {
      const audioTrack = localAudioStreamRef.current.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.enabled = !audioTrack.enabled;
        setMicActive(audioTrack.enabled);
      }
    }
  };

  // Snapshot PNG Capture
  const handleSnapshot = () => {
    const video = remoteVideoRef.current;
    if (!video || connStatus !== 'connected') return;
    const dataUrl = captureVideoSnapshot(video);
    if (!dataUrl) return;

    const now = new Date();
    const filename = `homeeye-snapshot-${now.getTime()}.png`;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    onRecordEvent({
      id: `snap-${Date.now()}`,
      cameraDeviceId: targetCameraId || 'active-camera',
      cameraName: resolvedCameraName,
      type: 'SNAPSHOT',
      timestamp: now.toISOString(),
      thumbnailDataUrl: dataUrl,
      downloadUrl: dataUrl,
    });
    onToast?.('스냅샷을 저장했습니다.', 'success');
  };

  // Local WebM Recording
  const handleToggleRecording = () => {
    if (isRecording) {
      stopRecording();
      return;
    }

    const stream = remoteStreamRef.current;
    if (!stream || connStatus !== 'connected') return;
    if (typeof MediaRecorder === 'undefined') {
      onToast?.('이 브라우저는 로컬 영상 녹화를 지원하지 않습니다.', 'error');
      return;
    }

    try {
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : MediaRecorder.isTypeSupported('video/webm')
          ? 'video/webm'
          : '';

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recordedChunksRef.current = [];
      recordingStartRef.current = Date.now();

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          recordedChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const durationSec = Math.max(1, Math.round((Date.now() - recordingStartRef.current) / 1000));
        const thumb = remoteVideoRef.current ? captureVideoSnapshot(remoteVideoRef.current) || undefined : undefined;

        const a = document.createElement('a');
        a.href = url;
        a.download = `homeeye-recording-${Date.now()}.webm`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);

        onRecordEvent({
          id: `rec-${Date.now()}`,
          cameraDeviceId: targetCameraId || 'active-camera',
          cameraName: resolvedCameraName,
          type: 'RECORDING',
          timestamp: new Date().toISOString(),
          durationSec,
          thumbnailDataUrl: thumb,
          downloadUrl: url,
        });
        onToast?.(`녹화 파일(${formatDuration(durationSec)})을 저장했습니다.`, 'success');
      };

      recorder.start(1000);
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
    } catch {
      onToast?.('영상 녹화를 시작할 수 없습니다.', 'error');
    }
  };

  const handleDisconnectClick = () => {
    wsRef.current?.close();
    cleanupPeer();
    onDisconnect?.();
  };

  const threshold = MOTION_THRESHOLDS[sensitivity];

  return (
    <div className={compact ? 'space-y-4' : 'grid grid-cols-1 xl:grid-cols-12 gap-6 items-start'}>
      {/* Left / Main Video Feed Column */}
      <div className={compact ? 'space-y-4' : 'xl:col-span-8 space-y-4'}>
        {/* Header & Camera Selector */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h2 className="font-display text-base font-semibold text-slate-100 truncate">
                {resolvedCameraName}
              </h2>
              <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                {connStatus === 'connected' ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    <span className="text-emerald-400">실시간 수신 중</span>
                  </>
                ) : connStatus === 'connecting' ? (
                  <span className="text-amber-400">연결 대기 중</span>
                ) : (
                  <span className="text-red-400">연결 끊김</span>
                )}
              </span>
            </div>
            <div className="mt-0.5 text-xs text-slate-400 flex items-center gap-2">
              <span>뷰어 관제 채널</span>
              {motionEnabled && connStatus === 'connected' && (
                <>
                  <span aria-hidden="true" className="text-slate-700">·</span>
                  <span className="font-mono tabular-nums">
                    움직임 변화율 {liveMotionScore.toFixed(1)}% (기준 {threshold.toFixed(1)}%)
                  </span>
                </>
              )}
            </div>
          </div>

          {!compact && cameraOptions.length > 0 && onSelectCamera && (
            <div className="flex items-center gap-2">
              <label htmlFor="camera-channel-select" className="text-xs text-slate-400 whitespace-nowrap">
                카메라 전환:
              </label>
              <select
                id="camera-channel-select"
                value={targetCameraId || ''}
                onChange={(e) => onSelectCamera(e.target.value)}
                className="px-3 py-1.5 text-xs bg-[#111827] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="">자동 연결 (활성 카메라)</option>
                {cameraOptions.map((cam) => (
                  <option key={cam.deviceId} value={cam.deviceId}>
                    {cam.deviceName} {cam.isStreaming ? '(송출 중)' : '(대기)'}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Video Viewport */}
        <div
          className={`relative rounded-xl overflow-hidden bg-[#050810] border transition-colors aspect-video ${
            motionAlertActive ? 'border-amber-500 ring-1 ring-amber-500/40' : 'border-slate-800'
          }`}
        >
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            muted={remoteMuted}
            className={`w-full h-full object-cover ${connStatus === 'connected' ? 'block' : 'hidden'}`}
          />

          {/* Recording Live Badge */}
          {isRecording && connStatus === 'connected' && (
            <div className="absolute top-3.5 left-3.5 px-2.5 py-1 rounded-md bg-red-600/90 text-white text-xs font-mono tabular-nums inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
              REC {formatDuration(recordingSec)}
            </div>
          )}

          {/* Motion Detection Alert Banner */}
          {motionAlertActive && connStatus === 'connected' && (
            <div className="absolute bottom-3.5 left-3.5 right-3.5 px-3.5 py-2 rounded-lg bg-amber-950/90 border border-amber-500/60 text-amber-100 text-xs flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 font-medium">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                움직임이 감지되어 이벤트 로그에 자동 기록되었습니다.
              </span>
              <span className="font-mono tabular-nums text-amber-300">{liveMotionScore.toFixed(1)}%</span>
            </div>
          )}

          {/* Waiting / Disconnected Overlay */}
          {connStatus !== 'connected' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#0B1120]">
              <div className="w-12 h-12 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center justify-center text-slate-400 mb-3">
                <Video className="w-6 h-6" />
              </div>
              <h3 className="font-display text-sm font-semibold text-slate-100">
                {connStatus === 'connecting'
                  ? 'CCTV 카메라 연결을 기다리는 중...'
                  : '카메라와의 연결이 끊어졌습니다'}
              </h3>
              <p className="text-xs text-slate-400 mt-1.5 max-w-md leading-relaxed">
                {connStatus === 'connecting'
                  ? '다른 기기에서 같은 계정으로 로그인해 카메라 송출을 시작하면 자동으로 연결됩니다.'
                  : '카메라 송출이 종료되었거나 네트워크가 일시 중단되었습니다.'}
              </p>
              <button
                type="button"
                onClick={connectSignaling}
                className="mt-4 px-4 py-2 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                다시 연결 요청
              </button>
            </div>
          )}
        </div>

        {/* Viewer Action Bar */}
        <div className="p-3.5 rounded-xl bg-[#111827] border border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={connStatus !== 'connected'}
              onClick={handleToggleMic}
              className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer border disabled:opacity-40 disabled:cursor-not-allowed ${
                micActive
                  ? 'bg-emerald-600/20 border-emerald-500/60 text-emerald-300'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100'
              }`}
            >
              {micActive ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
              {micActive ? '말하기 활성' : '마이크 말하기'}
            </button>

            <button
              type="button"
              disabled={connStatus !== 'connected'}
              onClick={() => setRemoteMuted((prev) => !prev)}
              className="px-3 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {remoteMuted ? <VolumeX className="w-3.5 h-3.5 text-slate-400" /> : <Volume2 className="w-3.5 h-3.5" />}
              {remoteMuted ? '음소거됨' : '소리 켜짐'}
            </button>

            <button
              type="button"
              disabled={connStatus !== 'connected'}
              onClick={handleSnapshot}
              className="px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <CameraIcon className="w-3.5 h-3.5" />
              스냅샷
            </button>

            <button
              type="button"
              disabled={connStatus !== 'connected'}
              onClick={handleToggleRecording}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                isRecording
                  ? 'bg-red-600 hover:bg-red-500 text-white'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-100'
              }`}
            >
              {isRecording ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  녹화 중지 ({formatDuration(recordingSec)})
                </>
              ) : (
                <>
                  <Circle className="w-3.5 h-3.5 text-red-500 fill-red-500" />
                  로컬 녹화
                </>
              )}
            </button>
          </div>

          {!compact && (
            <button
              type="button"
              onClick={handleDisconnectClick}
              className="px-4 py-2 text-xs font-semibold bg-red-600/90 hover:bg-red-500 text-white rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <PhoneOff className="w-3.5 h-3.5" />
              연결 종료
            </button>
          )}
        </div>

        {/* Motion Detection Settings Strip */}
        <div className="p-4 rounded-xl bg-[#111827] border border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMotionEnabled((prev) => !prev)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                motionEnabled
                  ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                  : 'bg-[#090D16] border-slate-700 text-slate-400'
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
              움직임 감지 {motionEnabled ? '켜짐' : '꺼짐'}
            </button>

            <button
              type="button"
              onClick={() => setSoundAlertEnabled((prev) => !prev)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                soundAlertEnabled
                  ? 'bg-slate-800 border-slate-600 text-slate-100'
                  : 'bg-[#090D16] border-slate-800 text-slate-400'
              }`}
            >
              알림음 {soundAlertEnabled ? '켜짐' : '꺼짐'}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-400">감지 민감도:</span>
            <div className="flex items-center p-0.5 bg-[#090D16] border border-slate-800 rounded-lg">
              {(
                [
                  { id: 'low', label: '낮음' },
                  { id: 'medium', label: '보통' },
                  { id: 'high', label: '높음' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSensitivity(item.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    sensitivity === item.id
                      ? 'bg-slate-800 text-slate-50'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Right Column: Security Events & Capture Gallery */}
      <aside className={compact ? 'bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3' : 'xl:col-span-4 bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4'}>
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-100">
              보안 이벤트 및 캡처 기록
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              움직임 감지 · 스냅샷 · 로컬 녹화 로그 ({events.length}건)
            </p>
          </div>
        </div>

        {events.length === 0 ? (
          <div className="py-10 px-4 text-center border border-dashed border-slate-800 rounded-lg">
            <Activity className="w-5 h-5 text-slate-600 mx-auto mb-2" />
            <div className="text-xs font-medium text-slate-300">기록된 이벤트가 없습니다</div>
            <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
              스트림 수신 중 움직임이 감지되거나 스냅샷·녹화를 실행하면 이곳에 타임라인으로 쌓입니다.
            </p>
          </div>
        ) : (
          <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
            {events.slice(0, 20).map((ev) => (
              <div
                key={ev.id}
                className="p-3 rounded-lg bg-[#090D16] border border-slate-800 flex items-start gap-3"
              >
                {ev.thumbnailDataUrl ? (
                  <img
                    src={ev.thumbnailDataUrl}
                    alt={`${ev.cameraName} 캡처`}
                    referrerPolicy="no-referrer"
                    className="w-20 h-12 rounded object-cover border border-slate-800 shrink-0"
                  />
                ) : (
                  <div className="w-20 h-12 rounded bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-500 shrink-0">
                    <Video className="w-4 h-4" />
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-xs font-semibold ${
                        ev.type === 'MOTION'
                          ? 'text-amber-400'
                          : ev.type === 'RECORDING'
                            ? 'text-red-400'
                            : 'text-blue-400'
                      }`}
                    >
                      {ev.type === 'MOTION'
                        ? '움직임 감지'
                        : ev.type === 'RECORDING'
                          ? `녹화 완료 (${formatDuration(ev.durationSec || 1)})`
                          : '스냅샷 저장'}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500">
                      {formatTimeShort(ev.timestamp)}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-400 truncate">
                    {ev.cameraName}
                    {typeof ev.motionScore === 'number' && (
                      <span className="font-mono tabular-nums text-slate-500">
                        {' '}· 변화율 {ev.motionScore.toFixed(1)}%
                      </span>
                    )}
                  </div>
                  {ev.downloadUrl && (
                    <a
                      href={ev.downloadUrl}
                      download={
                        ev.type === 'RECORDING'
                          ? `homeeye-recording-${ev.id}.webm`
                          : `homeeye-snapshot-${ev.id}.png`
                      }
                      className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-blue-400 hover:text-blue-300"
                    >
                      <Download className="w-3 h-3" />
                      파일 다시 다운로드
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </aside>
    </div>
  );
}
