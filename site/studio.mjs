const requests = new Map();
let worker, sequence=0;
function callEngine(action, bytes, options) {
  return new Promise((resolve,reject)=>{
    if(!worker){
      worker=new Worker(new URL('./midi-worker.js', import.meta.url),{type:'module'});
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
const refs = Object.fromEntries(['file','drop','demo','file-name','profile','intensity','amount','seed','run','roll','roll-empty','before','after','play','seek','elapsed','total','stats','st-onsets','st-velocity','st-shift','status','download'].map(id=>[id,$(id)]));
const state={bytes:null,name:'',original:null,result:null,mode:'before',pos:0,token:0,busy:false,playing:false,start:0,ordered:[],nextNote:0,raf:0};
const voices=new Set();
let ctx, master;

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
  refs.play.disabled=!playable; refs.seek.disabled=!playable;
  refs.run.disabled=!playable||state.busy; refs.download.disabled=!state.result;
  refs.before.setAttribute('aria-pressed',String(state.mode==='before'));
  refs.after.setAttribute('aria-pressed',String(state.mode==='after'));
  const icon=document.createElement('span');icon.setAttribute('aria-hidden','true');
  icon.textContent=state.playing?'Ⅱ':'▶';
  refs.play.replaceChildren(icon,document.createTextNode(state.playing?' Pause':' Play'));
  refs.seek.max=String(duration()||1);refs.seek.value=String(state.pos);
  refs.elapsed.textContent=time(state.pos);refs.total.textContent=time(duration());
  refs.stats.hidden=!state.result;
  refs['roll-empty'].hidden=playable;
  if(state.result){
    const s=state.result.stats||{};
    refs['st-onsets'].textContent=String(s.timingChanged??'—');
    refs['st-velocity'].textContent=String(s.velocityChanged??'—');
    refs['st-shift'].textContent=Number.isFinite(s.max_shift_ms)?s.max_shift_ms.toFixed(1)+' ms':'—';
  }
  draw();
}
function draw() {
  const canvas=refs.roll;
  const width=canvas.clientWidth,height=canvas.clientHeight;
  if(!width||!height)return;
  const ratio=Math.min(devicePixelRatio||1,2);
  if(canvas.width!==Math.round(width*ratio)||canvas.height!==Math.round(height*ratio)){
    canvas.width=Math.round(width*ratio); canvas.height=Math.round(height*ratio);
  }
  const g=canvas.getContext('2d');g.setTransform(ratio,0,0,ratio,0,0);g.clearRect(0,0,width,height);
  const x0=12,x1=width-12, y0=13,y1=height-13, max=Math.max(.01,duration());
  g.strokeStyle='#252b3a';g.lineWidth=1;
  for(let i=0;i<=8;i++){const x=x0+(x1-x0)*i/8;g.beginPath();g.moveTo(x,y0);g.lineTo(x,y1);g.stroke();}
  for(let i=0;i<=6;i++){const y=y0+(y1-y0)*i/6;g.beginPath();g.moveTo(x0,y);g.lineTo(x1,y);g.stroke();}
  const n=state.original?.notes||[];
  let min=62,maxp=62;
  for(const v of n){if(v.pitch<min)min=v.pitch;if(v.pitch>maxp)maxp=v.pitch;}
  min-=2;maxp+=2;
  function layer(notes,color){
    if(!notes)return;
    g.fillStyle=color;const step=Math.max(1,Math.ceil(notes.length/2400));
    for(let i=0;i<notes.length;i+=step){
      const item=notes[i];const x=x0+(x1-x0)*item.t/max,y=y1-(y1-y0)*(item.pitch-min)/(maxp-min);
      g.globalAlpha=.25+.63*Math.min(127,item.vel)/127;
      g.fillRect(x,y,Math.max(2,(x1-x0)*(item.e-item.t)/max),2);
    }g.globalAlpha=1;
  }
  layer(n,'#aa95b8');layer(state.result?.notes,'#f1c68c');
  if(state.pos>0&&n.length){const x=x0+(x1-x0)*state.pos/max;g.strokeStyle='#fff1db';g.beginPath();g.moveTo(x,y0);g.lineTo(x,y1);g.stroke();}
}
function disposeVoices(){
  if(!ctx)return;
  const now=ctx.currentTime;
  for(const v of voices){try{
    v.gain.gain.cancelScheduledValues(now);v.gain.gain.setTargetAtTime(0,now,.010);
    for(const osc of v.oscs)osc.stop(now+.04);
  }catch{}}
  voices.clear();
}
function pause(hold=true) {
  if(state.playing&&hold)state.pos=Math.max(0,Math.min(duration(),ctx.currentTime-state.start));
  state.playing=false; cancelAnimationFrame(state.raf);disposeVoices();refresh();
}
function voice(note,when,left) {
  if(voices.size>=48||note.chan===9||left<=.015)return;
  const hz=440*2**((note.pitch-69)/12), peak=.12*(note.vel/127)**1.35;
  const amp=ctx.createGain(), limit=Math.min(left,8), attack=Math.min(.013,limit*.24), tail=.34;
  amp.gain.setValueAtTime(.0001,when);amp.gain.exponentialRampToValueAtTime(Math.max(.0002,peak),when+attack);
  amp.gain.setTargetAtTime(Math.max(.0001,peak*.22),when+attack,.20);
  amp.gain.setTargetAtTime(.0001,when+limit,.085);amp.connect(master);
  const oscs=[['triangle',1,1],['sine',2.002,.15],['sine',3.997,.04]].map(([type,ratio,level])=>{
    const o=ctx.createOscillator(), gain=ctx.createGain();o.type=type;o.frequency.value=hz*ratio;gain.gain.value=level;
    o.connect(gain);gain.connect(amp);o.start(when);o.stop(when+limit+tail);
    return o;
  });
  const v={gain:amp,oscs};voices.add(v);
  oscs.at(-1).onended=()=>{amp.disconnect();voices.delete(v);};
}
function tick(){
  if(!state.playing)return;
  const now=ctx.currentTime;
  state.pos=Math.max(0,now-state.start);const reach=state.pos+.20;
  while(state.nextNote<state.ordered.length&&state.ordered[state.nextNote].t<=reach){
    const note=state.ordered[state.nextNote++], when=Math.max(now+.006,state.start+note.t);
    voice(note,when,Math.max(0,state.start+note.e-when));
  }
  if(state.pos>=duration()+.25){state.pos=0;pause(false);return;}
  refs.seek.value=String(Math.min(duration(),state.pos));refs.elapsed.textContent=time(state.pos);draw();
  state.raf=requestAnimationFrame(tick);
}
async function start(){
  if(!state.original?.notes?.length)return;
  try{
    const AC=window.AudioContext||window.webkitAudioContext;
    if(!AC)throw Error('This browser does not support the audio preview.');
    if(!ctx){ctx=new AC();master=ctx.createDynamicsCompressor();master.threshold.value=-12;master.ratio.value=5;master.connect(ctx.destination);}
    await ctx.resume();
    if(state.pos>=duration())state.pos=0;
    state.ordered=[...(state.mode==='after'?state.result.notes:state.original.notes)].sort((a,b)=>a.t-b.t);
    state.nextNote=0;while(state.nextNote<state.ordered.length&&state.ordered[state.nextNote].e<=state.pos)state.nextNote++;
    state.start=ctx.currentTime+.025-state.pos;state.playing=true;refresh();tick();
  }catch(e){message(e.message||'Audio playback could not start.',true);}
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
    const result=await callEngine('humanize',state.bytes,{profile:refs.profile.value,strength:Number(refs.intensity.value)/100,seed});
    if(state.token!==token)return;
    state.result=result;
    state.mode='after';message('Humanized. Switch between both versions at the same point, or download your MIDI.');
  }catch(e){message(e.message||'This MIDI could not be humanized.',true);}
  finally{state.busy=false;refresh();}
}
refs.file.addEventListener('change',()=>{const f=refs.file.files?.[0];refs.file.value='';void inputFile(f);});
for(const e of ['dragenter','dragover'])refs.drop.addEventListener(e,event=>{event.preventDefault();refs.drop.classList.add('over');});
refs.drop.addEventListener('dragleave',()=>refs.drop.classList.remove('over'));
refs.drop.addEventListener('drop',event=>{event.preventDefault();refs.drop.classList.remove('over');void inputFile(event.dataTransfer?.files?.[0]);});
refs.demo.addEventListener('click',async()=>{const token=++state.token;try{const res=await fetch(new URL('./sample.mid',import.meta.url));if(!res.ok)throw Error();await loadBytes(new Uint8Array(await res.arrayBuffer()),'Studio piano sketch.mid',true,token);}catch{if(token===state.token)message('The built-in demo could not load. You can still choose a local MIDI.',true);}});
refs.intensity.addEventListener('input',()=>{refs.amount.value=refs.intensity.value+'%';});
refs.run.addEventListener('click',()=>void run());
refs.before.addEventListener('click',()=>choose('before'));refs.after.addEventListener('click',()=>choose('after'));
refs.play.addEventListener('click',()=>state.playing?pause():void start());
refs.seek.addEventListener('input',()=>{const requested=Number(refs.seek.value);const was=state.playing;pause(false);state.pos=requested;refresh();if(was)void start();});
refs.download.addEventListener('click',()=>{if(!state.result)return;const url=URL.createObjectURL(new Blob([state.result.bytes],{type:'audio/midi'}));const a=document.createElement('a');a.href=url;a.download=state.name.replace(/\.midi?$/i,'')+'-humanized.mid';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);});
new ResizeObserver(draw).observe(refs.roll);
refresh();
