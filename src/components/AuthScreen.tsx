import React, { useState } from 'react';
import { Eye, EyeOff, ArrowRight, ShieldCheck, Video, Radio, Activity } from 'lucide-react';
import type { UserProfile } from '../types/homeeye';
import { SIMULATION_SCENES } from '../utils/device';

interface AuthScreenProps {
  onAuthSuccess: (token: string, user: UserProfile) => void;
}

export default function AuthScreen({ onAuthSuccess }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [nickname, setNickname] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const switchMode = (nextMode: 'login' | 'signup') => {
    setMode(nextMode);
    setFieldErrors({});
    setBanner(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldErrors({});
    setBanner(null);
    setIsSubmitting(true);

    try {
      if (mode === 'signup') {
        const res = await fetch('/users/new', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nickname, email, password }),
        });
        const data = await res.json().catch(() => ({}));

        if (res.ok) {
          setBanner({
            type: 'success',
            text: '회원가입이 완료되었습니다. 방금 등록한 계정으로 로그인해 주세요.',
          });
          setNickname('');
          setPassword('');
          setMode('login');
        } else if (res.status === 400 && data && typeof data === 'object' && !data.message) {
          setFieldErrors(data as Record<string, string>);
        } else {
          setBanner({
            type: 'error',
            text: data?.message || '회원가입 처리 중 오류가 발생했습니다.',
          });
        }
      } else {
        const res = await fetch('/users/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        });
        const data = await res.json().catch(() => ({}));

        if (res.ok && data.token && data.user) {
          onAuthSuccess(data.token, data.user);
        } else {
          setBanner({
            type: 'error',
            text: data?.message || '이메일 또는 비밀번호를 다시 확인해주세요.',
          });
        }
      }
    } catch {
      setBanner({
        type: 'error',
        text: '서버와 연결할 수 없습니다. 잠시 후 다시 시도해주세요.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDemoLogin = async () => {
    setFieldErrors({});
    setBanner(null);
    setIsSubmitting(true);
    try {
      const res = await fetch('/users/demo', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.token && data.user) {
        onAuthSuccess(data.token, data.user);
      } else {
        setBanner({ type: 'error', text: '체험 계정 로그인에 실패했습니다.' });
      }
    } catch {
      setBanner({ type: 'error', text: '서버 연결에 실패했습니다.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100 flex flex-col">
      {/* Top Bar */}
      <header className="w-full border-b border-slate-800/80 px-6 lg:px-10 h-16 flex items-center justify-between gap-8">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <div className="w-8 h-8 rounded-lg bg-blue-600/15 border border-blue-500/30 flex items-center justify-center text-blue-400">
            <Video className="w-4 h-4" />
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-slate-50">HomeEye</span>
        </div>
        <div className="hidden md:flex items-center gap-6 text-sm text-slate-400">
          <span>WebRTC P2P 스트리밍</span>
          <span aria-hidden="true" className="text-slate-700">·</span>
          <span>양방향 음성 통화</span>
          <span aria-hidden="true" className="text-slate-700">·</span>
          <span>실시간 움직임 감지</span>
        </div>
        <button
          type="button"
          onClick={handleDemoLogin}
          disabled={isSubmitting}
          className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          체험 계정으로 시작
        </button>
      </header>

      {/* Main Split Grid */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-6 lg:px-10 py-10 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-stretch">
        {/* Left Visual & Architecture Brief */}
        <section className="lg:col-span-7 flex flex-col justify-between gap-8">
          <div className="space-y-4">
            <p className="text-xs font-medium text-blue-400 tracking-wide">
              스마트 홈 CCTV 통합 관제 시스템
            </p>
            <h1 className="font-display text-3xl lg:text-5xl font-bold tracking-tight text-slate-50 leading-[1.15]">
              브라우저 하나로 완성하는
              <br />
              실시간 우리 집 보안 관제
            </h1>
            <p className="text-sm lg:text-base text-slate-400 max-w-xl leading-relaxed">
              여분의 스마트폰이나 PC를 카메라로 등록하고, 다른 기기에서 실시간 영상·양방향 음성·스냅샷·로컬 녹화·움직임 감지 알림까지 하나의 관제 화면에서 제어합니다.
            </p>
          </div>

          {/* Preview Frame */}
          <div className="relative rounded-xl overflow-hidden border border-slate-800 bg-[#111827] aspect-video">
            <img
              src={SIMULATION_SCENES[0].imageUrl}
              alt="거실 메인 홈 CCTV 관제 화면 미리보기"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover opacity-90"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#090D16]/90 via-[#090D16]/25 to-transparent" />
            <div className="absolute top-4 left-4 right-4 flex items-center justify-between text-xs font-mono text-slate-200">
              <span className="bg-[#090D16]/75 px-2.5 py-1 rounded border border-slate-700/70">
                CAM-01 · 거실 메인 CCTV
              </span>
              <span className="bg-[#090D16]/75 px-2.5 py-1 rounded border border-slate-700/70 tabular-nums">
                1280×720 · WebRTC P2P
              </span>
            </div>
            <div className="absolute bottom-4 left-4 right-4 grid grid-cols-3 gap-4 pt-3 border-t border-slate-700/60 text-xs">
              <div className="flex items-start gap-2">
                <Radio className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-medium text-slate-100">실시간 상태 동기화</div>
                  <div className="text-slate-400 mt-0.5">기기별 송출 여부 즉시 확인</div>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <Activity className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-medium text-slate-100">움직임 감지 &amp; 녹화</div>
                  <div className="text-slate-400 mt-0.5">브라우저 로컬 캡처·저장</div>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-medium text-slate-100">JWT 세션 격리</div>
                  <div className="text-slate-400 mt-0.5">계정별 전용 시그널링 룸</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Right Auth Panel */}
        <section className="lg:col-span-5 flex flex-col justify-center">
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-6 lg:p-8">
            {/* Mode Switch */}
            <div className="flex items-center p-1 bg-[#090D16] border border-slate-800 rounded-lg mb-6">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  mode === 'login'
                    ? 'bg-slate-800 text-slate-50'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                로그인
              </button>
              <button
                type="button"
                onClick={() => switchMode('signup')}
                className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  mode === 'signup'
                    ? 'bg-slate-800 text-slate-50'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                회원가입
              </button>
            </div>

            <div className="mb-6">
              <h2 className="font-display text-xl font-bold text-slate-50">
                {mode === 'login' ? '관제 센터 로그인' : '새 HomeEye 계정 만들기'}
              </h2>
              <p className="text-xs text-slate-400 mt-1.5">
                {mode === 'login'
                  ? '등록한 이메일 계정으로 기기 목록과 실시간 피드에 접속합니다.'
                  : '동일 계정으로 로그인한 기기끼리 안전하게 CCTV를 연결할 수 있습니다.'}
              </p>
            </div>

            {banner && (
              <div
                role="alert"
                className={`mb-5 px-3.5 py-2.5 rounded-lg text-xs border ${
                  banner.type === 'error'
                    ? 'bg-red-950/50 border-red-800/70 text-red-200'
                    : 'bg-emerald-950/50 border-emerald-800/70 text-emerald-200'
                }`}
              >
                {banner.text}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              {mode === 'signup' && (
                <div>
                  <label htmlFor="auth-nickname" className="block text-xs font-medium text-slate-300 mb-1.5">
                    닉네임
                  </label>
                  <input
                    id="auth-nickname"
                    type="text"
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    placeholder="예: 홍길동"
                    autoComplete="nickname"
                    className="w-full px-3.5 py-2.5 text-sm bg-[#090D16] border border-slate-700/80 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
                  />
                  {fieldErrors.nickname && (
                    <p className="mt-1.5 text-xs text-red-400">{fieldErrors.nickname}</p>
                  )}
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-slate-300 mb-1.5">
                  이메일
                </label>
                <input
                  id="auth-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  autoComplete="email"
                  className="w-full px-3.5 py-2.5 text-sm bg-[#090D16] border border-slate-700/80 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
                />
                {fieldErrors.email && (
                  <p className="mt-1.5 text-xs text-red-400">{fieldErrors.email}</p>
                )}
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium text-slate-300 mb-1.5">
                  비밀번호 {mode === 'signup' && <span className="text-slate-500 font-normal">(8~20자)</span>}
                </label>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="비밀번호 입력"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-[#090D16] border border-slate-700/80 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 보기'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {fieldErrors.password && (
                  <p className="mt-1.5 text-xs text-red-400">{fieldErrors.password}</p>
                )}
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full mt-2 py-2.5 px-4 bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <span>
                  {isSubmitting
                    ? '처리 중...'
                    : mode === 'login'
                      ? '로그인'
                      : '회원가입 완료'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            <div className="mt-6 pt-5 border-t border-slate-800 space-y-3">
              <button
                type="button"
                onClick={handleDemoLogin}
                disabled={isSubmitting}
                className="w-full py-2.5 px-4 bg-[#161F31] hover:bg-slate-800 border border-slate-700/80 text-slate-200 text-xs font-medium rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                계정 없이 체험 계정으로 바로 둘러보기
              </button>
              <p className="text-[11px] text-slate-500 text-center leading-relaxed">
                체험 계정에는 샘플 기기 목록이 포함되어 있으며, 1기기 셀프 테스트 모드에서 WebRTC 송출·관제를 즉시 확인할 수 있습니다.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
