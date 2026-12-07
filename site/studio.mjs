import { createSamplePiano } from './sample-piano.mjs';
const requests = new Map();
let worker, sequence=0;
function callEngine(action, bytes, options) {
  return new Promise((resolve,reject)=>{
    if(!worker){
      worker=new Worker(new URL('./midi-worker.js?v=waterfall1', import.meta.url),{type:'module'});
      worker.onmessage=({data})=>{
        const handler=requests.get(data.id);
        if(!handler)return;
        requests.delete(data.id);
        if(data.error)handler.reject(Error(data.error));else handler.resolve(data.payload);
      };
      worker.onerror=()=>{
        for(const handler of requests.values()) handler.reject(Error('The MIDI engine could not start. Reload and try again.'));
        requests.clear();worker.terminate();worker=null;
      };
    }
    const id=++sequence;
    requests.set(id,{resolve,reject});worker.postMessage({id,action,bytes,options});
  });
}

const $ = id => document.getElementById(id);
const refs = Object.fromEntries(['file','drop','demo','file-name','profile','intensity','amount','seed','run','roll','roll-empty','before','after','play','seek','elapsed','total','stats','st-onsets','st-velocity','st-shift','st-overlap','repair','zoom','status','download'].map(id=>[id,$(id)]));
const state={bytes:null,name:'',original:null,result:null,mode:'before',pos:0,token:0,busy:false,playing:false,start:0,ordered:[],nextNote:0,raf:0};
const voices=new Set();
let ctx, master, piano, playbackTicket=0;

function message(value, bad=false) {
  refs.status.textContent=value;
  refs.status.classList.toggle('error',bad);
}
function time(value) {
  const n=Math.max(0,Math.floor(value||0));return Math.floor(n/60)+':'+String(n%60).padStart(2,'0');
}
function duration() {
  return Math.max(0,state.result?.duration||0,state.original?.duration||0);
}
function refresh() {
  const playable=!!state.original?.notes?.length;
  refs.before.disabled=!playable; refs.after.disabled=!state.result;
  refs.play.disabled=!playable||state.loadingAudio; refs.seek.disabled=!playable;
  refs.run.disabled=!playable||state.busy; refs.download.disabled=!state.result;
  refs.before.setAttribute('aria-pressed',String(state.mode==='before'));
  refs.after.setAttribute('aria-pressed',String(state.mode==='after'));
  const icon=document.createElement('span');icon.setAttribute('aria-hidden','true');
  icon.textContent=state.playing?'Ⅱ':'▶';
  refs.play.replaceChildren(icon,document.createTextNode(state.loadingAudio?' Loading…':state.playing?' Pause':' Play'));
  refs.seek.max=String(duration()||1);refs.seek.value=String(state.pos);
  refs.elapsed.textContent=time(state.pos);refs.total.textContent=time(duration());
  refs.stats.hidden=!state.result;
  refs['roll-empty'].hidden=playable;
  if(state.result){
    const s=state.result.stats||{};
    refs['st-onsets'].textContent=String(s.timingChanged??'—');
    refs['st-velocity'].textContent=String(s.velocityChanged??'—');
    refs['st-shift'].textContent=Number.isFinite(s.max_shift_ms)?s.max_shift_ms.toFixed(1)+' ms':'—';
    refs['st-overlap'].textContent=String(s.overlapsFixed??'—');
    refs['st-overlap'].title=Number.isFinite(s.overlapsBefore)?s.overlapsBefore+' at input, '+s.overlapsAfter+' after processing':'';
    refs['st-overlap'].setAttribute('aria-label',refs['st-overlap'].title);
  }
  draw();
}

const tracks = new WeakMap();
function visualize(notes){
  if(tracks.has(notes))return tracks.get(notes);
  const list=notes.slice().sort((a,b)=>a.t-b.t||a.pitch-b.pitch);
  const last=new Map(),overlaps=new Set(),prefix=[];
  let maxEnd=0,min=127,max=0,total=0;
  for(let i=0;i<list.length;i++){
    const n=list[i];min=Math.min(min,n.pitch);max=Math.max(max,n.pitch);
    maxEnd=Math.max(maxEnd,n.e);prefix.push(maxEnd);
    const id=(n.track??0)+':'+n.chan+':'+n.pitch,prev=last.get(id);
    if(prev&&prev.e>n.t+.00001){overlaps.add(prev);overlaps.add(n);total++;}
    last.set(id,n);
  }
  const data={list,prefix,overlaps,total,min,max};tracks.set(notes,data);return data;
}
function draw(){
  const canvas=refs.roll,width=canvas.clientWidth,height=canvas.clientHeight;
  if(!width||!height)return;
  const dpr=Math.min(devicePixelRatio||1,2);
  if(canvas.width!==Math.round(width*dpr)||canvas.height!==Math.round(height*dpr)){
    canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
  }
  const g=canvas.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,width,height);
  const original=state.original?.notes,chosen=state.mode==='after'?state.result?.notes:original;
  const data=chosen&&visualize(chosen),base=original&&visualize(original);
  const strike=height-43, horizon=Number(refs.zoom.value)||3, x0=7, x1=width-7, y0=8;
  const low=Math.max(0,(base?.min??48)-Math.max(2,Math.floor(25-((base?.max??72)-(base?.min??48)))/2));
  const black=new Set([1,3,6,8,10]),active=new Map();
  let lo=Math.floor(low),hi=Math.min(127,Math.max(lo+24,(base?.max??72)+2));
  if(black.has(lo%12))lo--;
  if(black.has(hi%12))hi++;
  let whites=0;
  for(let midi=lo;midi<=hi;midi++)if(!black.has(midi%12))whites++;
  const w=(x1-x0)/whites,keys=[];
  let whiteIndex=0;
  for(let midi=lo;midi<=hi;midi++){
    const isBlack=black.has(midi%12);
    keys[midi]={midi,isBlack,x:isBlack?x0+w*(whiteIndex-.29):x0+w*whiteIndex,width:isBlack?w*.58:w};
    if(!isBlack)whiteIndex++;
  }
  g.fillStyle='#191b1d';g.fillRect(0,0,width,strike);
  for(let midi=lo;midi<=hi;midi++){
    const k=keys[midi];if(k.isBlack)continue;
    g.fillStyle='#1e2124';g.fillRect(k.x,0,k.width,strike);
    g.fillStyle=midi%12===0?'#454b52':'#2d3339';g.fillRect(k.x,0,1,strike);
  }
  const yAt=t=>strike-(t-state.pos)/horizon*(strike-y0);
  g.strokeStyle='#363c42';g.setLineDash([4,4]);
  const firstGuide=Math.ceil(state.pos*2)/2;
  for(let t=firstGuide;t<state.pos+horizon;t+=.5){const y=yAt(t);g.beginPath();g.moveTo(x0,y);g.lineTo(x1,y);g.stroke();}
  g.setLineDash([]);
  if(data){
    let left=0,right=data.prefix.length;while(left<right){const mid=(left+right)>>1;if(data.prefix[mid]<=state.pos)left=mid+1;else right=mid;}
    for(let i=left;i<data.list.length;i++){
      const n=data.list[i];if(n.t>state.pos+horizon)break;if(n.e<=state.pos||n.pitch<lo||n.pitch>hi)continue;
      const key=keys[n.pitch],x=key.x;
      const a=Math.max(y0,yAt(n.e)),b=Math.min(strike,yAt(n.t));
      const flagged=data.overlaps.has(n), velocity=Math.max(0,Math.min(127,n.vel))/127;
      if(n.t<=state.pos&&n.e>state.pos)active.set(n.pitch,{flagged,velocity});
      g.fillStyle=flagged?'#f6a38e':state.mode==='after'?'#d9f36e':'#9cc5ff';g.globalAlpha=.26+.74*velocity;
      const pad=Math.min(2,key.width*.13);
      g.beginPath();g.roundRect(x+pad,a,Math.max(2,key.width-pad*2),Math.max(2,b-a),Math.min(3,key.width*.21));g.fill();
      if(flagged&&w>=5){g.strokeStyle='#ffe8f1';g.lineWidth=.55;g.stroke();}
    }
  }
  g.globalAlpha=1;
  g.fillStyle='#89928b';g.fillRect(x0,strike,x1-x0,1);
  for(const layer of [false,true])for(let midi=lo;midi<=hi;midi++){
    const k=keys[midi],hit=active.get(midi);
    if(k.isBlack!==layer)continue;
    g.fillStyle=hit?(hit.flagged?'#f6a38e':state.mode==='after'?'#d9f36e':'#9cc5ff'):k.isBlack?'#24272a':'#edebe3';
    const high=k.isBlack?24:37;g.beginPath();g.roundRect(k.x+0.45,strike+2,Math.max(1,k.width-.9),high,[0,0,2,2]);g.fill();
    if(midi%12===0&&w>8){g.fillStyle=hit?'#211718':'#4d4b56';g.font='8px system-ui';g.textAlign='center';g.fillText('C'+(Math.floor(midi/12)-1),k.x+k.width/2,strike+34);}
  }
}
function disposeVoices(){
  if(!ctx)return;
  for(const h of voices){try{h.stop(ctx.currentTime);}catch{}}
  voices.clear();
}
function pause(hold=true) {
  playbackTicket++;state.loadingAudio=false;
  if(state.playing&&hold)state.pos=Math.max(0,Math.min(duration(),ctx.currentTime-state.start));
  state.playing=false;cancelAnimationFrame(state.raf);disposeVoices();refresh();
}
function voice(note,when,left,offset){
  if(note.chan===9||left<=.02||!piano)return;
  const h=piano.voice(note,when,Math.min(left,14),{offset});
  if(h){voices.add(h);h.ended.then(()=>voices.delete(h));}
}
function tick(){
  if(!state.playing)return;
  const now=ctx.currentTime;
  state.pos=Math.max(0,now-state.start);const reach=state.pos+.20;
  while(state.nextNote<state.ordered.length&&state.ordered[state.nextNote].t<=reach){
    const note=state.ordered[state.nextNote++], when=Math.max(now+.006,state.start+note.t);
    voice(note,when,Math.max(0,state.start+note.e-when),Math.max(0,when-(state.start+note.t)));
  }
  if(state.pos>=duration()+.25){state.pos=0;pause(false);return;}
  refs.seek.value=String(Math.min(duration(),state.pos));refs.elapsed.textContent=time(state.pos);draw();
  state.raf=requestAnimationFrame(tick);
}
async function start(){
  if(!state.original?.notes?.length)return;
  const ticket=++playbackTicket;
  try{
    const AC=window.AudioContext||window.webkitAudioContext;
    if(!AC)throw Error('This browser does not support the audio preview.');
    if(!ctx){ctx=new AC();master=ctx.createDynamicsCompressor();master.threshold.value=-12;master.ratio.value=4;master.connect(ctx.destination);piano=createSamplePiano(ctx,master,{baseUrl:new URL('./piano/',import.meta.url)});}
    state.loadingAudio=true;refresh();
    await ctx.resume();await piano.ready(state.mode==='after'?state.result.notes:state.original.notes);
    if(ticket!==playbackTicket)return;
    state.loadingAudio=false;
    if(state.pos>=duration())state.pos=0;
    state.ordered=[...(state.mode==='after'?state.result.notes:state.original.notes)].sort((a,b)=>a.t-b.t);
    state.nextNote=0;while(state.nextNote<state.ordered.length&&state.ordered[state.nextNote].e<=state.pos)state.nextNote++;
    state.start=ctx.currentTime+.025-state.pos;state.playing=true;refresh();tick();
  }catch(e){if(ticket===playbackTicket){state.loadingAudio=false;refresh();message(e.message||'The sampled piano could not load. Try again.',true);}}
}
function choose(which) {
  if(which==='after'&&!state.result)return;
  if(state.mode===which)return;
  const was=state.playing;pause();state.mode=which;refresh();if(was)void start();
}
async function loadBytes(bytes,name,applyDemo=false,token=++state.token){
  if(token!==state.token)return;
  try{
    const obj=await callEngine('inspect',bytes);
    if(token!==state.token)return;
    if(!obj.notes?.length)throw Error('No playable notes were found in this MIDI.');
    pause(false);state.bytes=bytes;state.name=name;state.original=obj;state.result=null;state.mode='before';state.pos=0;
    refs['file-name'].textContent=name+' · '+obj.notes.length.toLocaleString()+' notes';
    message('MIDI ready. Try the original, or choose a profile and humanize it.');
    if(applyDemo){refs.profile.value='ballad'; refs.intensity.value='80';refs.amount.value='80%'; await run();}
  }catch(e){message(e.message||'This MIDI could not be read.',true);}
  refresh();
}
async function inputFile(file){
  if(!file)return;
  if(!/\.midi?$/i.test(file.name)){message('Choose a .mid or .midi file.',true);return;}
  if(file.size>2*1024*1024){message('This studio accepts MIDI files up to 2 MB.',true);return;}
  const token=++state.token;
  try{await loadBytes(new Uint8Array(await file.arrayBuffer()),file.name,false,token);}catch{if(token===state.token)message('Could not read that file.',true);}
}
async function run(){
  if(!state.bytes||state.busy)return;
  pause();state.busy=true;refresh();message('Humanizing…');
  const token=state.token;
  await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
  try{
    if(state.token!==token)return;
    const seed=Number(refs.seed.value);
    if(!refs.seed.value||!Number.isSafeInteger(seed)||Math.abs(seed)>2147483647)throw Error('Use a whole number for the seed.');
    const result=await callEngine('humanize',state.bytes,{profile:refs.profile.value,strength:Number(refs.intensity.value)/100,seed,resolveOverlaps:refs.repair.checked});
    if(state.token!==token)return;
    state.result=result;
    state.mode='after';
    const fixed=result.stats?.overlapsFixed??0, after=result.stats?.overlapsAfter??0;
    message(fixed?('Humanized. '+fixed+' overlapping joins fixed.'+(after?' '+after+' left unchanged.':'')):'Humanized. Switch versions to compare the same moment.');
  }catch(e){message(e.message||'This MIDI could not be humanized.',true);}
  finally{state.busy=false;refresh();}
}
refs.file.addEventListener('change',()=>{const f=refs.file.files?.[0];refs.file.value='';void inputFile(f);});
for(const e of ['dragenter','dragover'])refs.drop.addEventListener(e,event=>{event.preventDefault();refs.drop.classList.add('over');});
refs.drop.addEventListener('dragleave',()=>refs.drop.classList.remove('over'));
refs.drop.addEventListener('drop',event=>{event.preventDefault();refs.drop.classList.remove('over');void inputFile(event.dataTransfer?.files?.[0]);});
refs.demo.addEventListener('click',async()=>{const token=++state.token;try{const res=await fetch(new URL('./sample.mid',import.meta.url));if(!res.ok)throw Error();await loadBytes(new Uint8Array(await res.arrayBuffer()),'Piano sketch.mid',true,token);}catch{if(token===state.token)message('The built-in demo could not load. You can still choose a local MIDI.',true);}});
refs.intensity.addEventListener('input',()=>{refs.amount.value=refs.intensity.value+'%';});
refs.run.addEventListener('click',()=>void run());
refs.before.addEventListener('click',()=>choose('before'));refs.after.addEventListener('click',()=>choose('after'));
refs.play.addEventListener('click',()=>state.playing?pause():void start());
refs.seek.addEventListener('input',()=>{const requested=Number(refs.seek.value);const was=state.playing;pause(false);state.pos=requested;refresh();if(was)void start();});
refs.download.addEventListener('click',()=>{if(!state.result)return;const url=URL.createObjectURL(new Blob([state.result.bytes],{type:'audio/midi'}));const a=document.createElement('a');a.href=url;a.download=state.name.replace(/\.midi?$/i,'')+'-humanized.mid';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);});
const monitor = $('monitor');
monitor?.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.repeat || event.isComposing ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      event.key.toLowerCase() !== 'a' || !state.result ||
      event.target?.closest?.('input, textarea, select, [contenteditable]')) return;
  event.preventDefault();
  choose(state.mode === 'after' ? 'before' : 'after');
});
refs.zoom.addEventListener('change',draw);
new ResizeObserver(draw).observe(refs.roll);
refresh();
