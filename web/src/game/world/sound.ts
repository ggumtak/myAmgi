const notes = {
  touch: [40,690],
  place: [90,315,227],
  leaf: [130,1530],
  seal: [100,177,103],
  cushion: [140,278,392],
  bell: [240,1320,1976],
  step: [66,221],
  soft: [80,294],
  pet: [300,523,659,784],
  flourish: [700,523,784,987,1175,1046],
  finish: [600,392,587,784,987],
};
export type Sound = keyof typeof notes;

export function instrument() {
  const ctx=new AudioContext({ latencyHint:'interactive' });
  const active=new Set<AudioScheduledSourceNode>();
  function play(sound: Sound) {
    if (document.hidden || ctx.state==='closed') return;
    if (ctx.state==='suspended') void ctx.resume().catch(()=>{});
    const [ms,...chord]=notes[sound];
    const paper=sound==='leaf';
    const d=ms/1000;
    for(const [i,f] of chord.entries()) {
      const t=ctx.currentTime+.003+i*d*(sound==='finish' ? .086:.55/chord.length);
      const end=ctx.currentTime+d+.006;
      const amp=ctx.createGain();
      amp.gain.setValueAtTime(.0001,t);
      amp.gain.exponentialRampToValueAtTime(.047/Math.sqrt(chord.length),t+.009);
      amp.gain.exponentialRampToValueAtTime(.0001,end);
      amp.connect(ctx.destination);
      let src: AudioScheduledSourceNode;
      if (paper) {
        const buffer=ctx.createBuffer(1,Math.ceil(d*ctx.sampleRate),ctx.sampleRate);
        const data=buffer.getChannelData(0);
        for(let n=0;n<data.length;n++) data[n]=Math.random()*2-1;
        const player=ctx.createBufferSource();
        const filter=ctx.createBiquadFilter();
        filter.type='bandpass';
        filter.frequency.value=f;
        player.buffer=buffer;
        player.connect(filter).connect(amp);
        src=player;
      } else {
        const tone=ctx.createOscillator();
        tone.type=['place','seal','step'].includes(sound)?'triangle':'sine';
        tone.frequency.setValueAtTime(f*1.09,t);
        tone.frequency.exponentialRampToValueAtTime(f,t+.031);
        tone.connect(amp);
        src=tone;
      }
      active.add(src);
      src.onended=()=>{
        src.disconnect();
        amp.disconnect();
        active.delete(src);
        if (!active.size && ctx.state==='running') void ctx.suspend().catch(()=>{});
      };
      src.start(t);
      src.stop(end);
    }
  }
  return {
    play,
    close: () => {
      for (const src of active) src.stop();
      active.clear();
      void ctx.close().catch(()=>{});
    },
  };
}
