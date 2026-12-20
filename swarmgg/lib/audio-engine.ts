let audioContext: AudioContext | null = null;
let masterGain: GainNode | null = null;
let drone: OscillatorNode | null = null;
let droneGain: GainNode | null = null;
let sequencer: ReturnType<typeof setInterval> | null = null;

function getContext() {
  if (typeof window === "undefined") {
    return null;
  }

  if (!audioContext) {
    const AudioContextClass =
      window.AudioContext ??
      (
        window as unknown as {
          webkitAudioContext?: typeof AudioContext;
        }
      ).webkitAudioContext;

    if (!AudioContextClass) {
      return null;
    }

    audioContext = new AudioContextClass();
  }

  return audioContext;
}

function getMasterGain(context: AudioContext) {
  if (!masterGain) {
    masterGain = context.createGain();
    masterGain.gain.value = 0;
    masterGain.connect(context.destination);
  }

  return masterGain;
}

function playNote(
  context: AudioContext,
  output: GainNode,
  frequency: number,
  startAt: number,
  duration: number,
  volume: number,
) {
  const oscillator = context.createOscillator();
  const envelope = context.createGain();

  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(frequency, startAt);

  envelope.gain.setValueAtTime(0.0001, startAt);
  envelope.gain.exponentialRampToValueAtTime(volume, startAt + 0.018);
  envelope.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);

  oscillator.connect(envelope);
  envelope.connect(output);

  oscillator.start(startAt);
  oscillator.stop(startAt + duration + 0.04);
}

export async function enableAudio() {
  const context = getContext();

  if (!context) {
    return null;
  }

  if (context.state === "suspended") {
    await context.resume();
  }

  return context;
}

export function startSignal() {
  const context = getContext();

  if (!context) {
    return;
  }

  const output = getMasterGain(context);

  output.gain.cancelScheduledValues(context.currentTime);
  output.gain.setTargetAtTime(0.22, context.currentTime, 0.08);

  if (!drone) {
    drone = context.createOscillator();
    drone.type = "sine";
    drone.frequency.value = 55;

    droneGain = context.createGain();
    droneGain.gain.value = 0.022;

    drone.connect(droneGain);
    droneGain.connect(output);
    drone.start();
  }

  if (sequencer) {
    return;
  }

  const notes = [220, 261.63, 293.66, 329.63, 392, 329.63, 293.66, 261.63];
  let index = 0;

  const tick = () => {
    const now = context.currentTime;
    const frequency = notes[index % notes.length];

    playNote(context, output, frequency, now, 0.54, 0.06);

    if (index % 4 === 0) {
      playNote(context, output, frequency / 2, now, 0.78, 0.035);
    }

    index += 1;
  };

  tick();
  sequencer = setInterval(tick, 380);
}

export function stopSignal() {
  if (sequencer) {
    clearInterval(sequencer);
    sequencer = null;
  }

  if (!audioContext || !masterGain) {
    return;
  }

  masterGain.gain.cancelScheduledValues(audioContext.currentTime);
  masterGain.gain.setTargetAtTime(0, audioContext.currentTime, 0.1);

  if (drone) {
    const currentDrone = drone;
    const currentDroneGain = droneGain;

    drone = null;
    droneGain = null;

    window.setTimeout(() => {
      try {
        currentDrone.stop();
        currentDroneGain?.disconnect();
      } catch {
        // The node may already have been stopped.
      }
    }, 320);
  }
}
