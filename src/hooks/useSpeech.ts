import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 브라우저 기본 음성 기능 (무료 · 앱 서버로 보내지 않음 · AI 아님)
 * - 듣기: speechSynthesis (기기 안의 영어 목소리)
 * - 말하기 인식: SpeechRecognition — 지원하는 브라우저에서만, 누를 때만 켠다.
 *   (사파리·크롬은 인식을 위해 음성을 애플·구글 서버로 보낼 수 있다. 화면에 안내)
 */

interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type RecognitionCtor = new () => RecognitionLike;

const recognitionCtor = (): RecognitionCtor | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export const ttsSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
export const recognitionSupported = () => !!recognitionCtor();

/** 영어 문장 읽어 주기 */
export function speakEnglish(text: string, rate = 0.95) {
  if (!ttsSupported() || !text.trim()) return false;
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  u.rate = rate;
  const voice = synth.getVoices().find((v) => v.lang === 'en-US') ?? synth.getVoices().find((v) => v.lang.startsWith('en'));
  if (voice) u.voice = voice;
  synth.speak(u);
  return true;
}

const ERROR_TEXT: Record<string, string> = {
  'not-allowed': '마이크 권한이 꺼져 있어요. 브라우저 설정에서 마이크를 허용하면 쓸 수 있어요.',
  'service-not-allowed': '이 브라우저에서는 음성 인식을 쓸 수 없어요.',
  'no-speech': '소리를 듣지 못했어요. 다시 눌러 말해 보세요.',
  network: '음성 인식 서버에 연결하지 못했어요.',
  'audio-capture': '마이크를 찾지 못했어요.',
};

/** 🎙 한 번 누르면 한 문장 듣기 (다시 누르면 멈춤) */
export function useRecognition() {
  const ref = useRef<RecognitionLike | null>(null);
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState('');

  const stop = useCallback(() => {
    ref.current?.stop();
  }, []);
  const reset = useCallback(() => {
    ref.current?.abort();
    ref.current = null;
    setListening(false);
    setTranscript('');
    setError('');
  }, []);
  const start = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    ref.current?.abort();
    const r = new Ctor();
    r.lang = 'en-US';
    r.interimResults = true;
    r.continuous = false;
    r.maxAlternatives = 1;
    r.onresult = (e) => {
      let t = '';
      for (let i = 0; i < e.results.length; i++) t += e.results[i][0]?.transcript ?? '';
      setTranscript(t.trim());
    };
    r.onerror = (e) => setError(ERROR_TEXT[e.error] ?? '음성 인식이 멈췄어요. 다시 눌러 보세요.');
    r.onend = () => setListening(false);
    ref.current = r;
    setTranscript('');
    setError('');
    setListening(true);
    try {
      r.start();
    } catch {
      setListening(false);
      setError('음성 인식을 시작하지 못했어요.');
    }
  }, []);
  useEffect(() => () => ref.current?.abort(), []);
  return {
    supported: recognitionSupported(),
    listening,
    transcript,
    error,
    start,
    stop,
    reset,
  };
}
