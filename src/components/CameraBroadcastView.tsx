import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  RefreshCw,
  Mic,
  MicOff,
  Square,
  Volume2,
  VolumeX,
  Sparkles,
  Zap,
  Users,
  VideoOff,
} from 'lucide-react';
import type { SimulationSceneId } from '../types/homeeye';
import {
  ICE_SERVERS,
  SIMULATION_SCENES,
  createSignalingUrl,
  formatClock,
} from '../utils/device';
import { createSimulatedCctvStream, type SimulatedFeedController } from '../utils/simulatedStream';

interface CameraBroadcastViewProps {
  token: string;
  deviceId: string;
  deviceName: string;
  initialSourceMode?: 'webcam' | 'simulation';
  initialSceneId?: SimulationSceneId;
  compact?: boolean;
  onStop?: () => void;
  onToast?: (message: string, type?: 'info' | 'success' | 'error') => void;
}

export default function CameraBroadcastView({
  token,
  deviceId,
  deviceName,
  initialSourceMode = 'webcam',
  initialSceneId = 'living-room',
  compact = false,
  onStop,
  onToast,
}: CameraBroadcastViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const streamRef = useRef<MediaStream | null>(null);
  const simControllerRef = useRef<SimulatedFeedController | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const isUnmountedRef = useRef(false);

  const [sourceMode, setSourceMode] = useState<'webcam' | 'simulation'>(initialSourceMode);
  const [sceneId, setSceneId] = useState<SimulationSceneId>(initialSceneId);
  const [useFrontCamera, setUseFrontCamera] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [connectedViewerCount, setConnectedViewerCount] = useState(0);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [incomingTalkback, setIncomingTalkback] = useState(false);
  const [clockText, setClockText] = useState(() => formatClock());

  // Live OSD clock
  useEffect(() => {
    const id = window.setInterval(() => setClockText(formatClock()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const updateViewerCount = useCallback(() => {
    let count = 0;
    for (const pc of peersRef.current.values()) {
      if (pc.connectionState === 'connected' || pc.connectionState === 'connecting') {
        count += 1;
      }
    }
    setConnectedViewerCount(count);
  }, []);

  const closeAllPeers = useCallback(() => {
    for (const pc of peersRef.current.values()) {
      pc.close();
    }
    peersRef.current.clear();
    setConnectedViewerCount(0);
    setIncomingTalkback(false);
  }, []);

  const createPeerForViewer = useCallback(
    (viewerSocketId: string): RTCPeerConnection => {
      const existing = peersRef.current.get(viewerSocketId);
      if (existing) {
        existing.close();
      }

      const pc = new RTCPeerConnection(ICE_SERVERS);
      peersRef.current.set(viewerSocketId, pc);

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, streamRef.current!);
        });
      }

      pc.onicecandidate = (event) => {
        if (event.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'candidate',
              targetSocketId: viewerSocketId,
              candidate: event.candidate,
            }),
          );
        }
      };

      pc.ontrack = (event) => {
        const audioEl = remoteAudioRef.current;
        if (audioEl && event.streams[0]) {
          audioEl.srcObject = event.streams[0];
          audioEl.play().catch(() => {});
          setIncomingTalkback(true);
        }
      };

      pc.onconnectionstatechange = () => {
        updateViewerCount();
        if (
          pc.connectionState === 'disconnected' ||
          pc.connectionState === 'failed' ||
          pc.connectionState === 'closed'
        ) {
          peersRef.current.delete(viewerSocketId);
          updateViewerCount();
          if (peersRef.current.size === 0) {
            setIncomingTalkback(false);
          }
        }
      };

      updateViewerCount();
      return pc;
    },
    [updateViewerCount],
  );

  const sendOfferToViewer = useCallback(
    async (viewerSocketId: string) => {
      try {
        const pc = createPeerForViewer(viewerSocketId);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'offer',
              targetSocketId: viewerSocketId,
              sdp: pc.localDescription,
            }),
          );
        }
      } catch (err) {
        console.error('[Camera] Failed to send offer:', err);
      }
    },
    [createPeerForViewer],
  );

  const connectSignaling = useCallback(() => {
    if (isUnmountedRef.current) return;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'camera_ready', deviceName }));
      return;
    }

    const url = createSignalingUrl({
      token,
      deviceId,
      role: 'CAMERA',
      deviceName,
    });
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsConnected(true);
      ws.send(JSON.stringify({ type: 'camera_ready', deviceName }));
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

      if (type === 'viewer_ready' && fromSocketId) {
        await sendOfferToViewer(fromSocketId);
      } else if (type === 'offer' && fromSocketId && message.sdp) {
        // Renegotiation from viewer (e.g. two-way mic activated)
        const pc = peersRef.current.get(fromSocketId) || createPeerForViewer(fromSocketId);
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(message.sdp as RTCSessionDescriptionInit));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          ws.send(
            JSON.stringify({
              type: 'answer',
              targetSocketId: fromSocketId,
              sdp: pc.localDescription,
            }),
          );
        } catch (err) {
          console.error('[Camera] Renegotiation offer failed:', err);
        }
      } else if (type === 'answer' && fromSocketId && message.sdp) {
        const pc = peersRef.current.get(fromSocketId);
        if (pc) {
          try {
            await pc.setRemoteDescription(new RTCSessionDescription(message.sdp as RTCSessionDescriptionInit));
          } catch (err) {
            console.error('[Camera] Failed to set remote answer:', err);
          }
        }
      } else if (type === 'candidate' && fromSocketId && message.candidate) {
        const pc = peersRef.current.get(fromSocketId);
        if (pc) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(message.candidate as RTCIceCandidateInit));
          } catch (err) {
            console.error('[Camera] Failed to add ICE candidate:', err);
          }
        }
      } else if (type === 'peer_disconnected' && fromSocketId) {
        const pc = peersRef.current.get(fromSocketId);
        if (pc) {
          pc.close();
          peersRef.current.delete(fromSocketId);
          updateViewerCount();
          if (peersRef.current.size === 0) {
            setIncomingTalkback(false);
          }
        }
      }
    };

    ws.onclose = () => {
      setWsConnected(false);
      if (!isUnmountedRef.current) {
        reconnectTimerRef.current = window.setTimeout(() => {
          connectSignaling();
        }, 2500);
      }
    };
  }, [createPeerForViewer, deviceId, deviceName, sendOfferToViewer, token, updateViewerCount]);

  const stopMediaTracks = useCallback(() => {
    if (simControllerRef.current) {
      simControllerRef.current.stop();
      simControllerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const replaceTracksOnActivePeers = useCallback((nextStream: MediaStream) => {
    const nextVideo = nextStream.getVideoTracks()[0];
    const nextAudio = nextStream.getAudioTracks()[0];

    for (const pc of peersRef.current.values()) {
      for (const sender of pc.getSenders()) {
        if (sender.track?.kind === 'video' && nextVideo) {
          sender.replaceTrack(nextVideo).catch(() => {});
        } else if (sender.track?.kind === 'audio' && nextAudio) {
          sender.replaceTrack(nextAudio).catch(() => {});
        }
      }
    }
  }, []);

  const startFeed = useCallback(
    async (mode: 'webcam' | 'simulation', frontCam: boolean, targetSceneId: SimulationSceneId) => {
      setCameraError(null);
      stopMediaTracks();

      if (mode === 'simulation') {
        const scene = SIMULATION_SCENES.find((s) => s.id === targetSceneId) || SIMULATION_SCENES[0];
        const controller = createSimulatedCctvStream(scene);
        simControllerRef.current = controller;
        streamRef.current = controller.stream;
        if (videoRef.current) {
          videoRef.current.srcObject = controller.stream;
          videoRef.current.play().catch(() => {});
        }
        setIsStreaming(true);
        replaceTracksOnActivePeers(controller.stream);
        connectSignaling();
        return;
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setIsStreaming(false);
        setCameraError('현재 브라우저 환경에서 카메라 장치에 접근할 수 없습니다. 아래 버튼으로 가상 CCTV 피드로 전환해 송출할 수 있습니다.');
        return;
      }

      try {
        let mediaStream: MediaStream;
        try {
          mediaStream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: frontCam ? 'user' : 'environment',
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: true,
          });
        } catch {
          mediaStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        }

        mediaStream.getAudioTracks().forEach((t) => {
          t.enabled = !micMuted;
        });

        streamRef.current = mediaStream;
        if (videoRef.current) {
          videoRef.current.srcObject = mediaStream;
          videoRef.current.play().catch(() => {});
        }
        setIsStreaming(true);
        replaceTracksOnActivePeers(mediaStream);
        connectSignaling();
      } catch {
        setIsStreaming(false);
        setCameraError(
          '카메라 권한이 거부되었거나 연결된 웹캠이 없습니다. 권한을 허용하거나 가상 CCTV 피드로 전환하여 송출할 수 있습니다.',
        );
      }
    },
    [connectSignaling, micMuted, replaceTracksOnActivePeers, stopMediaTracks],
  );

  // Start initial feed on mount
  useEffect(() => {
    isUnmountedRef.current = false;
    startFeed(sourceMode, useFrontCamera, sceneId);

    return () => {
      isUnmountedRef.current = true;
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'camera_stopped' }));
      }
      wsRef.current?.close();
      closeAllPeers();
      stopMediaTracks();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleToggleSourceMode = (nextMode: 'webcam' | 'simulation') => {
    setSourceMode(nextMode);
    startFeed(nextMode, useFrontCamera, sceneId);
  };

  const handleSelectScene = (nextSceneId: SimulationSceneId) => {
    setSceneId(nextSceneId);
    if (sourceMode === 'simulation' && simControllerRef.current) {
      const scene = SIMULATION_SCENES.find((s) => s.id === nextSceneId) || SIMULATION_SCENES[0];
      simControllerRef.current.setScene(scene);
    } else {
      setSourceMode('simulation');
      startFeed('simulation', useFrontCamera, nextSceneId);
    }
  };

  const handleSwitchLens = () => {
    const nextFront = !useFrontCamera;
    setUseFrontCamera(nextFront);
    if (sourceMode === 'webcam') {
      startFeed('webcam', nextFront, sceneId);
    }
  };

  const handleToggleMic = () => {
    const nextMuted = !micMuted;
    setMicMuted(nextMuted);
    if (streamRef.current) {
      streamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = !nextMuted;
      });
    }
  };

  const handleToggleSpeaker = () => {
    const nextMuted = !speakerMuted;
    setSpeakerMuted(nextMuted);
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = nextMuted;
    }
  };

  const handleTriggerMotion = () => {
    if (simControllerRef.current) {
      simControllerRef.current.triggerMotionBurst();
      onToast?.('시뮬레이션 피드에 움직임 이벤트를 발생시켰습니다.', 'info');
    }
  };

  const handleStopBroadcast = () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'camera_stopped' }));
    }
    wsRef.current?.close();
    closeAllPeers();
    stopMediaTracks();
    setIsStreaming(false);
    onStop?.();
  };

  return (
    <div className="space-y-4">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-base font-semibold text-slate-100 truncate">
              {deviceName}
            </h2>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium">
              {isStreaming && wsConnected ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                  <span className="text-red-400">송출 중</span>
                </>
              ) : (
                <span className="text-slate-400">대기 중</span>
              )}
            </span>
          </div>
          <div className="mt-0.5 text-xs text-slate-400 flex items-center gap-2">
            <span>{sourceMode === 'webcam' ? '실제 카메라 입력' : '가상 CCTV 시뮬레이션'}</span>
            <span aria-hidden="true" className="text-slate-700">·</span>
            <span className="inline-flex items-center gap-1 font-mono tabular-nums">
              <Users className="w-3 h-3" />
              연결 뷰어 {connectedViewerCount}명
            </span>
            {incomingTalkback && (
              <>
                <span aria-hidden="true" className="text-slate-700">·</span>
                <span className="text-emerald-400 font-medium">뷰어 음성 수신 중</span>
              </>
            )}
          </div>
        </div>

        {/* Source Mode Switch */}
        <div className="flex items-center p-0.5 bg-[#111827] border border-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => handleToggleSourceMode('webcam')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5 ${
              sourceMode === 'webcam'
                ? 'bg-slate-800 text-slate-50'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            웹캠
          </button>
          <button
            type="button"
            onClick={() => handleToggleSourceMode('simulation')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5 ${
              sourceMode === 'simulation'
                ? 'bg-slate-800 text-slate-50'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            가상 CCTV
          </button>
        </div>
      </div>

      {/* Main Video Stage */}
      <div className="relative rounded-xl overflow-hidden bg-[#050810] border border-slate-800 aspect-video">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`w-full h-full object-cover ${cameraError ? 'hidden' : 'block'}`}
        />

        {/* Hidden audio player for incoming Viewer Talkback */}
        <audio ref={remoteAudioRef} autoPlay playsInline muted={speakerMuted} />

        {/* Live OSD Overlay (only when streaming webcam; simulation already renders crisp OSD) */}
        {isStreaming && !cameraError && sourceMode === 'webcam' && (
          <div className="pointer-events-none absolute top-0 left-0 right-0 p-3.5 bg-gradient-to-b from-black/75 to-transparent flex items-center justify-between text-xs font-mono text-slate-100">
            <span>{deviceName}</span>
            <span className="tabular-nums">{clockText}</span>
          </div>
        )}

        {/* Camera Permission / Device Missing Error State */}
        {cameraError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#0B1120]">
            <div className="w-12 h-12 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center justify-center text-slate-400 mb-3">
              <VideoOff className="w-6 h-6" />
            </div>
            <h3 className="font-display text-sm font-semibold text-slate-100">
              실제 카메라를 활성화할 수 없습니다
            </h3>
            <p className="text-xs text-slate-400 mt-1.5 max-w-md leading-relaxed">
              {cameraError}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => handleToggleSourceMode('simulation')}
                className="px-4 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                가상 CCTV 피드로 전환하여 송출
              </button>
              <button
                type="button"
                onClick={() => startFeed('webcam', useFrontCamera, sceneId)}
                className="px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                카메라 다시 시도
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Simulation Controls Bar (when in simulation mode) */}
      {sourceMode === 'simulation' && (
        <div className="p-3.5 rounded-xl bg-[#111827] border border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-slate-400 mr-1">공간 장면:</span>
            {SIMULATION_SCENES.map((scene) => (
              <button
                key={scene.id}
                type="button"
                onClick={() => handleSelectScene(scene.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                  sceneId === scene.id
                    ? 'bg-blue-600/15 border-blue-500 text-blue-300'
                    : 'bg-[#090D16] border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {scene.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleTriggerMotion}
            className="px-3.5 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5" />
            움직임 이벤트 발생
          </button>
        </div>
      )}

      {/* Primary Camera Controls Toolbar */}
      <div className="p-3.5 rounded-xl bg-[#111827] border border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {sourceMode === 'webcam' && (
            <button
              type="button"
              onClick={handleSwitchLens}
              className="px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {useFrontCamera ? '후면 카메라로 전환' : '전면 카메라로 전환'}
            </button>
          )}

          <button
            type="button"
            onClick={handleToggleMic}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer border ${
              micMuted
                ? 'bg-red-950/40 border-red-800/70 text-red-300'
                : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100'
            }`}
          >
            {micMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
            {micMuted ? '송출 마이크 꺼짐' : '송출 마이크 켜짐'}
          </button>

          <button
            type="button"
            onClick={handleToggleSpeaker}
            className="px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            {speakerMuted ? <VolumeX className="w-3.5 h-3.5 text-slate-400" /> : <Volume2 className="w-3.5 h-3.5 text-emerald-400" />}
            {speakerMuted ? '수신 오디오 음소거' : '뷰어 음성 듣기'}
          </button>
        </div>

        {!compact && (
          <button
            type="button"
            onClick={handleStopBroadcast}
            className="px-4 py-2 text-xs font-semibold bg-red-600 hover:bg-red-500 text-white rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            송출 종료
          </button>
        )}
      </div>
    </div>
  );
}
