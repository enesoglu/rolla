/**
 * Ses geri bildirimi — dosya yok, Web Audio API ile sentezleniyor. Üç kısa
 * UI sesi için dosya/lisans/yükleme derdi gereksiz; ses tasarımı ileride
 * tema çalışmasıyla değişecek. Dışa açık yüzey bu dosyanın tamamı —
 * dosyaya geçiş gerekirse tek değişecek yer burası.
 *
 * `window` değil `globalThis` kullanılıyor: tarayıcıda ikisi aynı şeydir,
 * ama böylece testte jsdom kurmadan sahte AudioContext/localStorage
 * globalThis'e eklenebilir.
 */

type ToneSpec = {
  frequency: number;
  duration: number; // saniye
  type: OscillatorType;
  peakGain: number;
};

// İki yükselen nota, art arda.
const CORRECT_TONES: ToneSpec[] = [
  { frequency: 660, duration: 0.08, type: "sine", peakGain: 0.22 },
  { frequency: 880, duration: 0.08, type: "sine", peakGain: 0.22 },
];
const WRONG_TONES: ToneSpec[] = [
  { frequency: 160, duration: 0.18, type: "square", peakGain: 0.25 },
];
// Diğerlerinden daha kısık — nötr bir bildirim, ceza ya da ödül değil.
const PASS_TONES: ToneSpec[] = [
  { frequency: 440, duration: 0.06, type: "sine", peakGain: 0.12 },
];

const ATTACK_SECONDS = 0.005;
// exponentialRampToValueAtTime tam 0'a gidemez (RangeError); pratikte
// duyulmayan bir taban değere sönümlenir.
const RELEASE_FLOOR = 0.0001;

type GlobalWithAudio = typeof globalThis & {
  AudioContext?: new () => AudioContext;
  webkitAudioContext?: new () => AudioContext;
};

// undefined = henüz denenmedi, null = denendi ve kalıcı olarak başarısız.
let sharedContext: AudioContext | null | undefined;

function getAudioContextCtor(): (new () => AudioContext) | undefined {
  const g = globalThis as GlobalWithAudio;
  return g.AudioContext ?? g.webkitAudioContext;
}

function getContext(): AudioContext | null {
  if (sharedContext !== undefined) return sharedContext;
  try {
    const Ctor = getAudioContextCtor();
    sharedContext = Ctor ? new Ctor() : null;
  } catch {
    sharedContext = null;
  }
  return sharedContext;
}

function scheduleTone(ctx: AudioContext, spec: ToneSpec, startTime: number): void {
  const osc = ctx.createOscillator();
  osc.type = spec.type;
  osc.frequency.setValueAtTime(spec.frequency, startTime);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, startTime);
  gain.gain.linearRampToValueAtTime(spec.peakGain, startTime + ATTACK_SECONDS);
  gain.gain.exponentialRampToValueAtTime(RELEASE_FLOOR, startTime + spec.duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startTime);
  osc.stop(startTime + spec.duration + 0.02);
}

/**
 * Oyunun gerçek, senkron kullanıcı jestlerinin (harf tıklaması, cevap
 * kutusunda tuşa basma) İÇİNDE, herhangi bir await'ten önce çağrılmalı.
 * Safari/iOS, resume()'un jest event handler'ının senkron çağrı yığınında
 * olmasını istiyor — sunucu yanıtı geldikten sonra (bir await'in ardından)
 * çağrılırsa reddediyor. Idempotent: context zaten kurulu ve çalışıyorsa
 * no-op'tur, her jestte çağırmak zararsız.
 */
export function primeAudioContext(): void {
  try {
    const ctx = getContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
  } catch {
    // Ses asla oyunu bozmasın — hiç açılamıyorsa sessiz kalır.
  }
}

function playTones(specs: ToneSpec[]): void {
  if (isMuted()) return;
  // Ses asla oyunu bozmasın: AudioContext hiç açılamıyorsa veya planlama
  // sırasında bir tarayıcı tuhaflığı hata fırlatırsa sessizce yutulur.
  try {
    const ctx = getContext();
    if (!ctx) return;
    // Normalde primeAudioContext() burada zaten resume etmiş olur; bu
    // sadece prime hiç çağrılmadıysa (örn. ileride yeni bir çağrı yolu
    // eklenirse) diye bir güvenlik ağı.
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
    let cursor = ctx.currentTime;
    for (const spec of specs) {
      scheduleTone(ctx, spec, cursor);
      cursor += spec.duration;
    }
  } catch {
    // yut
  }
}

export function playCorrect(): void {
  playTones(CORRECT_TONES);
}

export function playWrong(): void {
  playTones(WRONG_TONES);
}

export function playPass(): void {
  playTones(PASS_TONES);
}

const MUTE_STORAGE_KEY = "rolla-sound-muted";

function getStorage(): Pick<Storage, "getItem" | "setItem"> | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function isMuted(): boolean {
  try {
    return getStorage()?.getItem(MUTE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setMuted(muted: boolean): void {
  try {
    getStorage()?.setItem(MUTE_STORAGE_KEY, muted ? "1" : "0");
  } catch {
    // localStorage kullanılamıyor olabilir (gizli sekme, devre dışı) — yut.
  }
}
