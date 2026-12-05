import { AcousticVadDetector } from '../../shared/acousticVad';
import { ContinuousVoice } from '../../shared/continuousVoice';

function makeSineFrame(freqHz: number, amplitude: number, sampleRate = 16000, size = 1024): Float32Array {
  const out = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    out[i] = amplitude * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

describe('AcousticVadDetector', () => {
  test('ignores silence and low ambient noise', () => {
    const vad = new AcousticVadDetector();
    const quiet = makeSineFrame(400, 0.005);
    for (let i = 0; i < 15; i++) {
      const res = vad.processFrame(quiet);
      expect(res.isSpeechStart).toBe(false);
      expect(res.isSpeaking).toBe(false);
    }
  });

  test('rejects short transient clicks (1-2 frames) without triggering barge-in', () => {
    const vad = new AcousticVadDetector({ speechFramesRequired: 4 });
    const click = makeSineFrame(600, 0.12);
    const silence = new Float32Array(1024);

    expect(vad.processFrame(click).isSpeechStart).toBe(false);
    expect(vad.processFrame(click).isSpeechStart).toBe(false);
    expect(vad.processFrame(silence).isSpeechStart).toBe(false);
    expect(vad.processFrame(click).isSpeechStart).toBe(false);
  });

  test('triggers isSpeechStart on sustained speech frames and re-arms after silence', () => {
    const vad = new AcousticVadDetector({ speechFramesRequired: 4, silenceFramesReset: 3 });
    const voice = makeSineFrame(450, 0.12);
    const silence = new Float32Array(1024);

    expect(vad.processFrame(voice).isSpeechStart).toBe(false);
    expect(vad.processFrame(voice).isSpeechStart).toBe(false);
    expect(vad.processFrame(voice).isSpeechStart).toBe(false);
    expect(vad.processFrame(voice).isSpeechStart).toBe(true);
    // Subsequent frames while still speaking do not fire duplicate speechStart
    expect(vad.processFrame(voice).isSpeechStart).toBe(false);

    // Silence resets speaking state
    vad.processFrame(silence);
    vad.processFrame(silence);
    const afterSilence = vad.processFrame(silence);
    expect(afterSilence.isSpeaking).toBe(false);
  });
});

describe('ContinuousVoice acoustic barge-in', () => {
  test('interrupts playback immediately on acoustic barge-in when speakerMode is false, ignores when true', () => {
    let engine: any;
    let interrupted = 0;
    let cancelled = 0;
    let activeUtterance: any;

    const voice = new ContinuousVoice({
      recognition: () => {
        engine = { abort: jest.fn(), start: () => engine.onstart?.() };
        return engine;
      },
      utterance: (text: string) => ({ text }),
      synthesis: {
        cancel: () => { cancelled++; },
        speak: (u: any) => { activeUtterance = u; u.onstart?.(); },
      },
      changed: () => {},
      text: () => {},
      interrupt: () => { interrupted++; },
    }, 'en', { speakerMode: false });

    voice.start();
    voice.speak('This is a long spoken response that the user will interrupt.');
    expect(voice.state.phase).toBe('speaking');
    expect(activeUtterance).toBeTruthy();

    const beforeInterrupt = interrupted;
    const beforeCancel = cancelled;
    engine.onacousticbargein();

    expect(voice.state.phase).toBe('listening');
    expect(interrupted).toBe(beforeInterrupt + 1);
    expect(cancelled).toBe(beforeCancel + 1);

    // In speakerMode, acoustic barge-in should be suppressed to prevent echo self-interruption
    voice.setSpeakerMode(true);
    voice.speak('Another spoken reply while speakers are active.');
    expect(voice.state.phase).toBe('speaking');
    const speakerInterrupts = interrupted;
    engine.onacousticbargein();
    expect(voice.state.phase).toBe('speaking');
    expect(interrupted).toBe(speakerInterrupts);

    voice.dispose();
  });
});
