// Dry contact noise and rapidly damped resonances model a wooden knock.
const tableSound = (() => {
 const toggle = document.getElementById('sound');
 let context, noise, output;
 let enabled = true;
 try { enabled = localStorage.getItem('mahjong-muted') !== 'true'; } catch {}
 function unlock() {
  if (!enabled) return;
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return;
  if (!context) {
   context = new Audio();
   output = context.createGain();
   output.gain.value = .55;
   output.connect(context.destination);
   noise = context.createBuffer(1, Math.ceil(context.sampleRate * .12), context.sampleRate);
   const samples = noise.getChannelData(0);
   for (let i=0;i<samples.length;i++) samples[i] = Math.random()*2-1;
  }
  if (context.state === 'suspended') context.resume().catch(()=>{});
 }
 function knock(at, {pitch=180, strength=.22, length=.065}={}) {
  const contact = context.createBufferSource();
  contact.buffer = noise;
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 730;
  const strike = context.createGain();
  strike.gain.setValueAtTime(strength*.75,at);
  strike.gain.exponentialRampToValueAtTime(.0005,at+.017);
  contact.connect(filter).connect(strike).connect(output);
  contact.start(at); contact.stop(at+.019);

  for(const [ratio, level, damping] of [[1,.83,1],[2.37,.35,.58],[3.19,.13,.32]]) {
   const mode = context.createOscillator();
   mode.frequency.value = pitch*ratio;
   const envelope = context.createGain();
   envelope.gain.setValueAtTime(0,at);
   envelope.gain.linearRampToValueAtTime(strength*level,at+.0015);
   envelope.gain.exponentialRampToValueAtTime(.0005,at+length*damping);
   mode.connect(envelope).connect(output);
   mode.start(at); mode.stop(at+length*damping);
  }
 }
 function play(event, soft=false) {
  if (!enabled || !context) return;
  const t=context.currentTime+.012;
  switch(event) {
   case 'select':
    knock(t,{pitch:215,strength:.13,length:.043}); break;
   case 'lift':
    knock(t,{pitch:195,strength:.15});
    knock(t+.095,{pitch:166,strength:.18}); break;
   case 'land':
    knock(t,{pitch:176,strength:.18}); break;
   case 'discard':
    knock(t,{pitch:131,strength:soft ? .21 : .34,length:.085}); break;
   case 'claim':
    knock(t,{pitch:183}); knock(t+.10,{pitch:151,strength:.24}); break;
   case 'deal':
    for(let i=0;i<9;i++) knock(t+i*.071,{pitch:150+Math.random()*55,strength:.09+Math.random()*.06}); break;
   case 'win':
    knock(t,{pitch:205}); knock(t+.12,{pitch:178}); knock(t+.25,{pitch:137,strength:.28}); break;
  }
 }
 function update() {
  toggle.textContent = enabled ? 'Sound on' : 'Sound off';
  toggle.setAttribute('aria-pressed',String(enabled));
  if(output) output.gain.setValueAtTime(enabled?.55:0, context.currentTime);
 }
 toggle.onclick=()=>{
  enabled=!enabled;
  try { localStorage.setItem('mahjong-muted', String(!enabled)); } catch {}
  if(enabled) unlock();
  update();
  if(enabled) play('select');
 };
 window.addEventListener('pointerdown',unlock,true);
 window.addEventListener('keydown',unlock,true);
 update();
 return {play};
})();
