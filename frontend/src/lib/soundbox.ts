/**
 * Digital Browser "UPI Soundbox" Utility
 * Synthesizes an instant melodic payment chime via Web Audio API and optional
 * spoken Indian English / Hindi payment announcements via Web Speech API.
 * Safe in restricted iframes/SSR and handles browser autoplay unlock gracefully.
 */

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

/**
 * Unlocks Web Audio playback on an explicit user interaction (e.g. toggling Soundbox ON).
 */
export async function unlockSoundboxAudio(): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.02);
    return true;
  } catch {
    return false;
  }
}

/**
 * Plays a crisp, pleasant 3-note ascending chime (C5 -> E5 -> G5) without external audio files.
 */
export async function playPaymentChime(): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.11;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === notes.length - 1 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.32);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.34);
    });
    return true;
  } catch {
    return false;
  }
}

export type SoundboxLanguage = 'en-IN' | 'hi-IN';

export interface SpeakPaymentCreditParams {
  amountInr: number;
  senderName?: string;
  lang?: SoundboxLanguage;
  voiceEnabled?: boolean;
  isTest?: boolean;
}

/**
 * Formats an integer/paise INR credit cleanly and speaks it after the melodic chime.
 */
export async function speakPaymentCredit(params: SpeakPaymentCreditParams): Promise<void> {
  await playPaymentChime();

  if (params.voiceEnabled === false) return;
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

  const amountVal = Number(params.amountInr || 0);
  const formattedAmt = Number.isInteger(amountVal)
    ? String(amountVal)
    : amountVal.toFixed(2);
  const lang: SoundboxLanguage = params.lang === 'hi-IN' ? 'hi-IN' : 'en-IN';
  const testPrefix = params.isTest ? 'Test mode: ' : '';
  const senderClause = params.senderName ? ` from ${params.senderName}` : '';

  const text =
    lang === 'hi-IN'
      ? `${params.isTest ? 'टेस्ट मोड: ' : ''}SumioPay par ${formattedAmt} rupaye prapt hue${params.senderName ? `, ${params.senderName} se` : ''}`
      : `${testPrefix}Received rupees ${formattedAmt} on SumioPay${senderClause}`;

  setTimeout(() => {
    try {
      const synth = window.speechSynthesis;
      synth.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = lang;
      utter.rate = 0.98;
      utter.pitch = 1.02;
      const voices = synth.getVoices();
      const preferredVoice =
        voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(lang.slice(0, 2))) ||
        null;
      if (preferredVoice) {
        utter.voice = preferredVoice;
      }
      synth.speak(utter);
    } catch {
      // Ignore environments restricting speech synthesis
    }
  }, 360);
}
