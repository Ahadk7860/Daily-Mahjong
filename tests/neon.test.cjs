const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = readFileSync(require('node:path').join(__dirname, '../neon.js'), 'utf8');
async function simulate({ reduced = false, seen = false, fail = false } = {}) {
  const root = { dataset: {neon:'loading'}, hasAttribute() { return 'neon' in this.dataset; }, removeAttribute() { delete this.dataset.neon; } };
  const listeners = {};
  const motion = { matches: reduced, addEventListener(_, fn) { this.onchange = fn; } };
  const replay = { hidden:true, addEventListener(_,fn) { this.click=fn; } };
  const animations = [];
  function element() { return { animate(keyframes, timing) { let resolve; const finished = new Promise(r => resolve=r); const a={finished, duration:timing.duration,keyframes, finish:resolve, cancel(){resolve();}};animations.push(a);return a; } }; }
  const parts = Object.fromEntries(['.neon-upper','.neon-lower','.neon-wall-spill','.neon-off'].map(name=>[name,element()]));
  const stage = { querySelector: name=>parts[name], querySelectorAll:name=>name === '.neon-circuit' ? [element(),element()] : name === '.neon-off' ? [element(),element()] : [{decode:()=>fail?Promise.reject(new Error('image failed')):Promise.resolve()}] };
  const storage = new Map(seen ? [['neon-house-v1','seen']] : []);
  const document = {documentElement:root,hidden:false,querySelector:name=>name==='.neon-stage'?stage:replay, addEventListener:(name,fn)=>listeners[name]=fn};
  const context = {window:{},document,matchMedia:()=>motion,Element:{prototype:{animate(){}}},sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},Promise};
  vm.runInNewContext(source,context);
  await new Promise(resolve=>setImmediate(resolve));
  return {root,replay,motion,animations,document,listeners};
}
(async()=>{
  const reduced=await simulate({reduced:true});assert.equal(reduced.root.dataset.neon,'settled');assert.equal(reduced.animations.length,0);assert.equal(reduced.replay.hidden,true);
  const seen=await simulate({seen:true});assert.equal(seen.root.dataset.neon,'settled');assert.equal(seen.animations.length,0);
  const broken=await simulate({fail:true});assert.equal(broken.root.dataset.neon,'failed');assert.equal(broken.replay.hidden,true);
  const first=await simulate();assert.equal(first.root.dataset.neon,'igniting');assert.ok(first.animations.every(a=>a.duration===8000));assert.equal(JSON.stringify(first.animations[0].keyframes),JSON.stringify(first.animations[1].keyframes));
  const light=first.animations[0].keyframes; let dips=0;
  for(let i=1;i<light.length;i++){const drop=light[i-1].opacity-light[i].opacity;if(drop>0){dips++;assert.ok(drop<=.15);}if(light[i].opacity!==light[i-1].opacity)assert.ok((light[i].offset-light[i-1].offset)*8000>=1000);}
  assert.equal(dips,1);
  first.animations.forEach(a=>a.finish());await new Promise(r=>setImmediate(r));assert.equal(first.root.dataset.neon,'settled');
  first.replay.click();assert.equal(first.root.dataset.neon,'igniting');first.document.hidden=true;first.listeners.visibilitychange();assert.equal(first.root.dataset.neon,'settled');
  const changed=await simulate();changed.motion.matches=true;changed.motion.onchange();assert.equal(changed.root.dataset.neon,'settled');assert.equal(changed.replay.hidden,true);
  console.log('Neon checks passed (8-second synchronized warm-up, one shallow dip, slow transitions): reduced motion, repeat visit, failed assets, completion, replay/tab interruption, preference change.');
})().catch(error=>{console.error(error);process.exitCode=1;});
