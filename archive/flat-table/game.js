const $ = id => document.getElementById(id);
const seats = ['east','south','west','north'];
const names = ['Jo','You','Leon','May'];
const suits = ['dots','bamboo','characters'];
const tiles = [...suits.flatMap(s => Array.from({length:9},(_,i)=>s+'-'+(i+1))), ...['east','south','west','north'].map(s=>'winds-'+s), ...['red','green','white'].map(s=>'dragons-'+s)];
const bonuses = ['flowers-plum','flowers-orchid','flowers-bamboo','flowers-chrysanthemum','seasons-spring','seasons-summer','seasons-autumn','seasons-winter'];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let state, timer, flight;
const human = 1;
function image(id) {
 const img = document.createElement('img');
 img.src = '../../tiles/'+id+'.webp';
 img.alt = id.replace('-', ' ');
 return img;
}
function button(label, click, primary=false, disabled=false) {
 const el = document.createElement('button');
 el.textContent = label; el.onclick = click; el.disabled = disabled;
 if (primary) el.className = 'primary';
 return el;
}
function sort(hand) { hand.sort((a,b)=>tiles.indexOf(a)-tiles.indexOf(b)); }
function schedule(fn, delay=560) { clearTimeout(timer); timer=setTimeout(fn,reduced.matches ? 100 : delay); }
function reset() {
 tableSound.play('deal');
 clearTimeout(timer); flight?.cancel(); document.querySelector('.flying')?.remove();
 const wall = [...tiles.flatMap(t=>[t,t,t,t]), ...bonuses];
 for(let i=wall.length-1;i>0;i--) { const j=Math.floor(Math.random()*(i+1)); [wall[i],wall[j]]=[wall[j],wall[i]]; }
 state={wall,hands:[[],[],[],[]],melds:[[],[],[],[]],flowers:[[],[],[],[]],discards:[[],[],[],[]],turn:0,phase:'setup',selected:null,latest:null,message:'Building the wall and dealing the hands…'};
 for(let i=0;i<13;i++) for(let p=0;p<4;p++) take(p);
 take(0);
 state.hands.forEach(sort);
 document.body.classList.toggle('setup',!reduced.matches);
 render();
 schedule(()=>{ document.body.classList.remove('setup'); afterDraw(0); },1200);
}
function take(p, replacement=false) {
 while(state.wall.length) {
  const id = replacement ? state.wall.pop() : state.wall.shift();
  if(!bonuses.includes(id)) { state.hands[p].push(id); return id; }
  state.flowers[p].push(id); replacement=true;
 }
 return null;
}
function arrangements(hand, required) {
 const counts = tiles.map(t=>hand.filter(x=>x===t).length);
 const found=[];
 function build(groups, pair) {
  const i=counts.findIndex(n=>n>0);
  if(i<0) { if(pair!==null && groups.length===required) found.push({groups,pair}); return; }
  if(pair===null && counts[i]>=2) {
   counts[i]-=2; build(groups,i); counts[i]+=2;
  }
  if(groups.length===required) return;
  if(counts[i]>=3) { counts[i]-=3; build([...groups,[i,i,i]],pair); counts[i]+=3; }
  if(i<27 && i%9<7 && counts[i+1] && counts[i+2]) {
   counts[i]--; counts[i+1]--; counts[i+2]--;
   build([...groups,[i,i+1,i+2]],pair);
   counts[i]++; counts[i+1]++; counts[i+2]++;
  }
 }
 build([],null); return found;
}
function score(p, claim=null) {
 const exposed=state.melds[p], hand=[...state.hands[p],...(claim?[claim]:[])];
 const ids=hand.map(t=>tiles.indexOf(t));
 const orphans=[0,8,9,17,18,26,27,28,29,30,31,32,33];
 if(!exposed.length && ids.length===14 && ids.every(i=>orphans.includes(i)) && orphans.every(i=>ids.includes(i))) return 10;
 const suitSet=new Set([...ids,...exposed.flat()].filter(i=>i<27).map(i=>Math.floor(i/9)));
 const honors=[...ids,...exposed.flat()].some(i=>i>=27);
 const flowers=state.flowers[p];
 let base=Number(!claim)+Number(!exposed.length)+Number(!flowers.length)+Number(!state.wall.length);
 for(let i=0;i<8;i+=4) base += bonuses.slice(i,i+4).every(t=>flowers.includes(t)) ? 2 : Number(flowers.includes(bonuses[i+p]));
 if(suitSet.size===1) base+=honors?3:7;
 return Math.max(0,...arrangements(hand,4-exposed.length).map(({groups,pair})=>{
  const all=[...groups,...exposed], pungs=all.filter(g=>g[0]===g[1]);
  const dragons=pungs.filter(g=>g[0]>=31).length;
  if(!suitSet.size || dragons===3 || pungs.filter(g=>g[0]>=27 && g[0]<=30).length===4 || all.every(g=>g.length===4)) return 10;
  let faan=base+dragons+pungs.filter(g=>g[0]===27).length+pungs.filter(g=>g[0]===27+p).length;
  if(pungs.length===4) faan+=3;
  if(!pungs.length && pair<31 && pair!==27 && pair!==27+p) faan++;
  return Math.min(10,faan);
 }));
}
function finish(p, faan=0, discarder=null) {
 const earned=[0,0,0,8,16,24,32,48,64,96,128][faan];
 state.phase='finished';
 if(p!==null) tableSound.play('win');
 state.message=p===null?'The wall is empty. The hand is a draw.':(p===human?'Mahjong!':names[p]+' wins.')+' '+faan+' faan · '+(discarder===null ? earned*1.5 : earned)+' points'+(discarder===null ? ' on a self-draw.' : ' from '+names[discarder]+'.');
 render();
}
function afterDraw(p, canWin=true) {
 state.canWin=canWin;
 state.turn=p; state.phase=p===human?'discard':'bot';
 state.message=p===human?'Your turn. Select a tile to discard.':names[p]+' is choosing a discard…';
 render();
 if(p!==human) schedule(()=>{
  const faan=score(p);
  if(canWin && faan>=3) { finish(p,faan); return; }
  const hand=state.hands[p];
  function keep(t) {
   const i=tiles.indexOf(t);
   return hand.reduce((n,x)=>{const j=tiles.indexOf(x);return n+(j===i?4:i<27 && Math.floor(i/9)===Math.floor(j/9) && Math.abs(i-j)<3?3-Math.abs(i-j):0);},0);
  }
  const index=hand.reduce((best,t,i)=>keep(t)<keep(hand[best])?i:best,0);
  discard(p,index);
 });
}
function draw(p) {
 if(!state.wall.length) { finish(null); return; }
 const from=document.querySelector('.wall i.next')?.getBoundingClientRect();
 const tile=take(p);
 if(!tile) { finish(null); return; }
 if(p===human) tableSound.play('lift');
 if(p!==human || reduced.matches || !from) { if(p===human) tableSound.play('land'); afterDraw(p); return; }
 state.phase='pull'; state.message='Pulling a tile from the shared wall…'; render();
 const target=$('rack').lastElementChild.getBoundingClientRect();
 const ghost=image(tile); ghost.className='flying'; ghost.alt='';
 const x=from.x+from.width/2-target.width/2, y=from.y+from.height/2-target.height/2;
 Object.assign(ghost.style,{left:x+'px',top:y+'px',width:target.width+'px'});
 document.body.append(ghost);
 const dx=target.x-x, dy=target.y-y, hand=state;
 flight=ghost.animate([{transform:'scale(.35)'},{transform:'translate('+dx*.45+'px,'+(dy*.45-62)+'px) scale(1.45) rotate(-8deg)',offset:.46},{transform:'translate('+dx+'px,'+dy+'px)'}],{duration:770,easing:'ease-in-out'});
 flight.finished.catch(()=>{}).then(()=>{ghost.remove(); if(hand===state) { tableSound.play('land'); afterDraw(p); }});
}
function calls(p, from, id) {
 const hand=state.hands[p], i=tiles.indexOf(id), matches=hand.filter(t=>t===id).length;
 const options=[], faan=score(p,id);
 if(faan>=3) options.push({name:'Mahjong',priority:3,faan});
 if(!state.wall.length) return options;
 if(matches>=2) options.push({name:'Pung',priority:2,used:[i,i]});
 if(matches>=3) options.push({name:'Kong',priority:2,used:[i,i,i]});
 if(p===(from+1)%4 && i<27) for(let n=i-2;n<=i;n++) {
  if(n<0 || Math.floor(n/9)!==Math.floor(i/9) || Math.floor((n+2)/9)!==Math.floor(i/9)) continue;
  const used=[n,n+1,n+2].filter(j=>j!==i);
  if(used.every(j=>hand.includes(tiles[j]))) options.push({name:'Chow '+(n%9+1)+'–'+(n%9+3),priority:1,used});
 }
 return options;
}
function discard(p,index) {
 tableSound.play('discard',p!==human);
 const [id]=state.hands[p].splice(index,1);
 state.discards[p].push(id); state.latest={p,id}; state.selected=null;
 const pending=seats.flatMap((_,i)=>i===p?[]:calls(i,p,id).map(call=>({...call,p:i})));
 function resolve(own) {
  const choice=[...pending.filter(c=>c.p!==human),...(own?[own]:[])].sort((a,b)=>b.priority-a.priority || (a.p-p+4)%4-(b.p-p+4)%4)[0];
  if(choice?.faan) { finish(choice.p,choice.faan,p); return; }
  if(choice) {
   tableSound.play('claim');
   state.discards[p].pop(); state.latest=null;
   for(const j of choice.used) state.hands[choice.p].splice(state.hands[choice.p].indexOf(tiles[j]),1);
   state.melds[choice.p].push([...choice.used,tiles.indexOf(id)].sort((a,b)=>a-b));
   if(choice.name==='Kong' && !take(choice.p,true)) { finish(null); return; }
   afterDraw(choice.p,choice.name==='Kong'); return;
  }
  if(!state.wall.length) { finish(null); return; }
  state.turn=(p+1)%4; state.phase=state.turn===human?'draw':'bot';
  state.message=state.turn===human?'Your turn. Draw from the shared wall.':names[state.turn]+' is drawing…';
  render();
  if(state.turn!==human) schedule(()=>draw(state.turn));
 }
 const yours=pending.filter(c=>c.p===human);
 state.phase=yours.length?'claim':'bot';
 state.message=names[p]+' discarded '+image(id).alt+'.';
 state.options=yours; state.resolve=resolve;
 render();
 if(!yours.length) schedule(()=>resolve(null),400);
}
function render() {
 const {turn,phase,selected,wall,latest}=state;
 for(const opponent of document.querySelectorAll('[data-hand]')) {
  const p=Number(opponent.dataset.hand);
  const count=state.hands[p].length;
  opponent.setAttribute('aria-label',names[p]+' has '+count+' concealed tiles');
  if(opponent.children.length!==count) {
   opponent.replaceChildren(...Array.from({length:count},()=>document.createElement('i')));
  }
 }
 const rack=$('rack');
 rack.replaceChildren(...state.hands[human].map((id,i)=>{
  const b=button('',()=>{tableSound.play('select');state.selected=i;render();rack.children[i].focus();},false,phase!=='discard');
  b.append(image(id));b.setAttribute('aria-pressed',String(i===selected));b.style.setProperty('--order',i);
  if(phase==='pull' && i===state.hands[human].length-1)b.classList.add('landing');
  return b;
 }));
 for(let p=0;p<4;p++) {
  const heading=document.createElement('strong');heading.textContent=names[p]+' · '+seats[p][0].toUpperCase()+seats[p].slice(1)+' discards';
  const row=state.discards[p].map((id,i)=>{const img=image(id);if(latest?.p===p && i===state.discards[p].length-1)img.classList.add('latest');return img;});
  $(seats[p]).replaceChildren(heading,...row);
  document.querySelector('.seat.'+seats[p]).classList.toggle('active',p===turn && phase!=='finished');
 }
 const stacks=Math.ceil(wall.length/2);
 const walls=[...document.querySelectorAll('.wall')];
 walls.forEach((side,j)=>{
  const size=Math.floor(stacks/4)+(j<stacks%4?1:0);
  side.replaceChildren(...Array.from({length:size},(_,i)=>{
   const el=document.createElement('i');el.style.setProperty('--order',i);el.style.flexShrink='0';
   if(j===3 && i===size-1 && phase==='draw')el.className='next';
   return el;
  }));
 });
 $('remaining').textContent='Wall · '+wall.length+' tiles';
 $('status').textContent=state.message;
 $('revealed').replaceChildren(...state.melds.flatMap((groups,p)=>{
  const ids=[...groups.flat().map(i=>tiles[i]),...state.flowers[p]];
  if(!ids.length)return [];
  const cluster=document.createElement('span');cluster.textContent=names[p]+': ';cluster.append(...ids.map(image));return [cluster];
 }));
 const actions=[];
 if(phase==='draw')actions.push(button('Draw tile',()=>draw(human),true));
 if(phase==='discard') {
  const faan=score(human);
  if(state.canWin && faan>=3)actions.push(button('Declare Mahjong',()=>finish(human,faan),true));
  actions.push(button('Discard selected',()=>discard(human,selected),true,selected===null));
 }
 if(phase==='claim') {
  actions.push(button('Pass',()=>state.resolve(null)));
  for(const call of state.options) actions.push(button(call.name,()=>state.resolve(call),true));
 }
 $('choices').replaceChildren(...actions);
}
$('reset').onclick=reset;
$('help').onclick=()=>$('guide').showModal();
reset();
