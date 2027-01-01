import { api } from './api.js';

// --- Playback: a queue, so sentences can be fetched ahead and spoken in order ---

let current = null; // { abort, audio, chain }

export function stopSpeaking() {
  if (!current) return;
  current.abort.abort();
  current.audio?.pause();
  current.finish?.();
  current = null;
}

// iPhones only allow sound from an element that was first played during a tap. So there is one
// shared element, unlocked with a moment of silence on the first tap.
const player = new Audio();
function unlock() {
  document.removeEventListener('click', unlock, true);
  const header = [0x46464952, 38, 0x45564157, 0x20746d66, 16, 0x10001, 8000, 16000, 0x100002, 0x61746164, 2];
  const url = URL.createObjectURL(new Blob([new Uint32Array(header), new Uint8Array(2)], { type: 'audio/wav' }));
  player.src = url;
  player.play().catch(() => {});
}
document.addEventListener('click', unlock, true);

function play(session, blob) {
  if (session.abort.signal.aborted) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const audio = player;
    audio.src = url;
    const done = () => { URL.revokeObjectURL(url); resolve(); };
    session.audio = audio;
    session.finish = done;
    audio.onended = done;
    audio.onerror = done;
    audio.play().catch((error) => { done(); if (error.name === 'NotAllowedError') reject(error); });
  });
}

export function speechQueue() {
  stopSpeaking();
  const session = { abort: new AbortController(), chain: Promise.resolve() };
  current = session;
  return {
    add(text, slow = false) {
      const clip = api.tts(text, slow, session.abort.signal);
      clip.catch(() => {}); // reported through the chain below
      session.chain = session.chain.then(async () => play(session, await clip));
      session.chain.catch(() => {});
    },
    // Resolves true when everything was spoken, false when it was interrupted.
    async finished() {
      try {
        await session.chain;
      } catch (error) {
        if (!session.abort.signal.aborted) throw error;
      }
      return !session.abort.signal.aborted;
    },
  };
}

export function speak(text, slow = false) {
  const queue = speechQueue();
  queue.add(text, slow);
  return queue.finished();
}

// --- Recording ---

let stream = null;
let context = null;
let recording = null;

async function openMicrophone() {
  if (stream?.getAudioTracks()[0]?.readyState === 'live') return stream;
  if (!navigator.mediaDevices) throw new Error('This browser only allows the microphone on a secure (https) address.');
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (error) {
    throw new Error(error.name === 'NotFoundError'
      ? 'No microphone found. Connect one and try again.'
      : 'The microphone is blocked. Allow it for this page in the browser, then try again.');
  }
  return stream;
}

export function releaseMicrophone() {
  recording?.cancel();
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
}

// Records until the learner stops talking, or stop() is called. Resolves to a Blob, or null if cancelled.
export async function record({ onLevel = () => {}, silence = 1800, signal } = {}) {
  recording?.cancel();
  stopSpeaking();
  const input = await openMicrophone();
  if (signal?.aborted) return null;
  context ??= new AudioContext();
  await context.resume();
  const source = context.createMediaStreamSource(input);
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const recorder = new MediaRecorder(input);
  const chunks = [];
  let cancelled = false;
  recorder.ondataavailable = (event) => chunks.push(event.data);

  const result = new Promise((resolve) => {
    recorder.onstop = () => resolve(cancelled ? null : new Blob(chunks, { type: recorder.mimeType }));
  });
  const stop = () => { if (recorder.state !== 'inactive') recorder.stop(); };
  const session = { stop, cancel: () => { cancelled = true; stop(); } };
  recording = session;
  signal?.addEventListener('abort', stop, { once: true });
  recorder.start();

  const started = performance.now();
  let floor = Infinity;
  let spokeAt = 0;
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    const level = Math.sqrt(samples.reduce((sum, s) => sum + s * s, 0) / samples.length);
    const now = performance.now();
    floor = Math.min(floor * 1.005, Math.max(level, 0.0005));
    if (level > Math.max(0.01, floor * 3)) spokeAt = now;
    onLevel(Math.min(1, level * 8));
    const quiet = spokeAt ? now - spokeAt > silence : now - started > 9000;
    if (quiet || now - started > 90000) stop();
  }, 50);

  try {
    return await result;
  } finally {
    clearInterval(timer);
    source.disconnect();
    if (recording === session) recording = null;
  }
}
