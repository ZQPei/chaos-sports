let ctx = null;
let enabled = true;

export function setSoundEnabled(val) {
  enabled = Boolean(val);
}

export function isSoundEnabled() {
  return enabled;
}

function getCtx() {
  if (!enabled) return null;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  if (!ctx) ctx = new Ctor();
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

function playTone(freqStart, freqEnd, duration, type = 'triangle', gainVal = 0.14, delay = 0) {
  const c = getCtx();
  if (!c) return;
  const now = c.currentTime + delay;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freqStart, now);
  if (freqEnd !== freqStart) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), now + duration);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(gainVal, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(c.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

function playNoise(duration, filterFreq = 800, gainVal = 0.16, delay = 0) {
  const c = getCtx();
  if (!c) return;
  const now = c.currentTime + delay;
  const len = Math.max(1, Math.floor(c.sampleRate * duration));
  const buffer = c.createBuffer(1, len, c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);

  const src = c.createBufferSource();
  src.buffer = buffer;

  const filter = c.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(filterFreq, now);

  const gain = c.createGain();
  gain.gain.setValueAtTime(gainVal, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(c.destination);
  src.start(now);
}

export function playSfx(kind) {
  if (!enabled) return;
  try {
    switch (kind) {
      case 'countdown':
        playTone(520, 520, 0.12, 'sine', 0.14);
        break;
      case 'go':
        playTone(880, 1180, 0.25, 'triangle', 0.18);
        playNoise(0.14, 1800, 0.18);
        break;
      case 'jump':
        playTone(260, 620, 0.14, 'sine', 0.14);
        break;
      case 'dash':
        playTone(440, 220, 0.11, 'sawtooth', 0.09);
        playNoise(0.1, 2200, 0.08);
        break;
      case 'hit':
        playTone(170, 65, 0.12, 'square', 0.14);
        playNoise(0.09, 900, 0.14);
        break;
      case 'boing':
        playTone(220, 720, 0.2, 'sine', 0.16);
        break;
      case 'banana_slip':
      case 'trip':
        playTone(760, 180, 0.24, 'sawtooth', 0.13);
        playTone(480, 260, 0.18, 'triangle', 0.1, 0.12);
        break;
      case 'boost':
      case 'rocket':
        playTone(320, 960, 0.26, 'sawtooth', 0.11);
        break;
      case 'shockwave':
        playTone(520, 90, 0.3, 'sawtooth', 0.15);
        playNoise(0.2, 1200, 0.16);
        break;
      case 'pickup':
      case 'coin':
      case 'clear':
        playTone(660, 990, 0.1, 'triangle', 0.13);
        playTone(990, 1320, 0.12, 'triangle', 0.11, 0.06);
        break;
      case 'chili':
        playTone(360, 880, 0.18, 'square', 0.12);
        playTone(540, 1180, 0.22, 'triangle', 0.12, 0.09);
        break;
      case 'kick':
        playTone(190, 85, 0.09, 'triangle', 0.15);
        break;
      case 'goal':
        playTone(523, 523, 0.11, 'triangle', 0.15, 0);
        playTone(659, 659, 0.11, 'triangle', 0.15, 0.09);
        playTone(784, 1046, 0.24, 'triangle', 0.16, 0.18);
        break;
      case 'bomb_pass':
        playTone(420, 740, 0.11, 'square', 0.12);
        break;
      case 'boom':
        playTone(120, 34, 0.42, 'sawtooth', 0.22);
        playNoise(0.42, 650, 0.28);
        break;
      case 'splash':
        playNoise(0.32, 1400, 0.2);
        playTone(340, 140, 0.18, 'sine', 0.12);
        break;
      case 'sweep_reverse':
        playTone(680, 340, 0.15, 'square', 0.11);
        playTone(340, 760, 0.18, 'square', 0.11, 0.14);
        break;
      case 'finish':
        playTone(587, 587, 0.1, 'triangle', 0.15, 0);
        playTone(880, 1175, 0.28, 'triangle', 0.17, 0.1);
        break;
      case 'podium':
        playTone(523, 523, 0.12, 'triangle', 0.14, 0);
        playTone(659, 659, 0.12, 'triangle', 0.14, 0.13);
        playTone(784, 784, 0.12, 'triangle', 0.14, 0.26);
        playTone(1046, 1046, 0.36, 'triangle', 0.18, 0.39);
        break;
      default:
        break;
    }
  } catch {}
}
