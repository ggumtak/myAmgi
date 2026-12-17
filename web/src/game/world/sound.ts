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
  flourish: [700,523,784,987,1046],
  level: [220,658,879],
  hire: [420,330,660,1320],
  growth: [550,523,659,784],
  bind: [710,196,392,494,587],
  tiger: [570,247,370,494,740],
  sloth: [810,392,494,587,784],
  unicorn: [710,784,988,1175,1568],
  dragon: [640,294,440,587,880],
  rally: [410,740,988,740,988],
  guest: [630,1760,2093,1319,1568],
  coins: [700,1568,1318,1174,1046],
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
      if (active.size>=4) {
        const old=active.values().next().value!;
        active.delete(old);
        old.stop();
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
