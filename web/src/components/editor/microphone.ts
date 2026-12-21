// One acquisition or recorder (including its final data event) per editor.
export function microphone() {
  let generation = 0;
  let pending = false;
  let active: MediaRecorder | undefined;

  function release(recorder: MediaRecorder) {
    recorder.onstop = recorder.ondataavailable = recorder.onerror = null;
    if (recorder.state !== 'inactive') {
      try { recorder.stop(); } catch { /* still release the tracks */ }
    }
    recorder.stream.getTracks().forEach(track => track.stop());
    active = undefined;
  }

  return {
    dispose() {
      ++generation;
      pending = false;
      if (active) release(active);
    },
    async toggle(recording: (on: boolean) => void, fallback: () => void, saveFailed: () => void,
      onStart: () => (blob: Blob, current: () => boolean) => void) {
      if (pending) return;
      if (active) {
        if (active.state === 'inactive') return;
        try { active.stop(); } catch {
          if (active) release(active);
          saveFailed();
        }
        recording(false);
        return;
      }
      const id = generation;
      const current = () => id === generation;
      pending = true;
      let stream: MediaStream | undefined;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!current()) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        const recorder = new MediaRecorder(stream);
        active = recorder;
        const save = onStart();
        const chunks: Blob[] = [];
        let failed = false;
        recorder.ondataavailable = ev => {
          if (ev.data.size) chunks.push(ev.data);
        };
        recorder.onerror = () => {
          // The final dataavailable and stop events follow the error.
          failed = true;
        };
        recorder.onstop = () => {
          if (active !== recorder) return;
          try {
            if (failed && !chunks.length) saveFailed();
            else save(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }), current);
          } finally {
            release(recorder);
            recording(false);
          }
        };
        recorder.start();
        recording(true);
      } catch {
        if (!current()) return;
        if (active) release(active);
        else stream?.getTracks().forEach(track => track.stop());
        fallback();
      } finally {
        if (current()) pending = false;
      }
    },
  };
}
