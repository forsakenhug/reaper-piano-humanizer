-- Piano Humanizer v7.1 | motor expressivo para REAPER / Lua 5.4
-- Original author: Gustavo Santos (forsakenhug).
-- Public REAPER edition v7.1; see README for behavior and limitations.
-- Preserva notas, pitches, canais, tempo, selecao e controles por padrao.
-- O motor trabalha em segundos reais e semínimas; não altera tempo markers.
local M={}
local pi=math.pi
local function clamp(x,a,b) return math.max(a,math.min(b,x)) end
local function round(x) return math.floor(x+0.5) end
local function sortedcopy(t,fn)
  local r={} for i,x in ipairs(t) do r[i]=x end table.sort(r,fn) return r
end
local function key(n) return n.chan..":"..n.pitch end
local function cmp(a,b) if a.t==b.t then return a.pitch<b.pitch else return a.t<b.t end end
local profiles={
  romantic_virtuoso={push=0.19,curve=9,melody=8,bass=3,inner=-10,roll=0.008,legato=0.009,fatigue=3,phrase=4,swing=0},
  classical={push=0.11,curve=5,melody=6,bass=2,inner=-7,roll=0.005,legato=0.006,fatigue=2,phrase=4,swing=0},
  ballad={push=0.14,curve=7,melody=9,bass=2,inner=-8,roll=0.012,legato=0.016,fatigue=1,phrase=4,swing=0},
  jazz={push=0.10,curve=5,melody=6,bass=3,inner=-7,roll=0.005,legato=0.003,fatigue=2,phrase=4,swing=0.12},
  blues={push=0.13,curve=5,melody=5,bass=4,inner=-5,roll=0.005,legato=0.001,fatigue=2,phrase=4,swing=0.12},
  bossa_nova={push=0.07,curve=4,melody=5,bass=3,inner=-7,roll=0.007,legato=0.004,fatigue=1,phrase=4,swing=0},
  pop={push=0.06,curve=4,melody=5,bass=3,inner=-5,roll=0.005,legato=0.005,fatigue=1,phrase=4,swing=0},
  stride={push=0.10,curve=5,melody=6,bass=5,inner=-5,roll=0.004,legato=-0.008,fatigue=3,phrase=4,swing=0.08},
  ragtime={push=0.07,curve=4,melody=5,bass=4,inner=-5,roll=0.004,legato=-0.010,fatigue=2,phrase=4,swing=0},
  flamenco={push=0.14,curve=6,melody=5,bass=4,inner=-4,roll=0.006,legato=-0.008,fatigue=3,phrase=4,swing=0}
}
M.profiles=profiles
-- Determinismo, sem alterar math.randomseed global.
local function rng(seed)
  local x=math.floor(seed or 2026)%2147483647
  if x==0 then x=1 end
  return function() x=(48271*x)%2147483647 return x/2147483647 end
end
local function groups(notes,window)
  local g={}
  for _,n in ipairs(sortedcopy(notes,cmp)) do
    local last=g[#g]
    if not last or n.t-last.t>window then
      last={t=n.t,qn=n.qn,notes={},low=n.pitch,high=n.pitch};g[#g+1]=last
    end
    last.notes[#last.notes+1]=n
    last.low=math.min(last.low,n.pitch);last.high=math.max(last.high,n.pitch)
  end
  return g
end
-- Inferência das mãos por continuidade de posição e divisão de acordes.
-- Um campo hand (L/R) conhecido tem prioridade. Não promete digitação exata.
local function hands(notes)
  local gs=groups(notes,0.018)
  local L,R=48,72
  for _,g in ipairs(gs) do
    table.sort(g.notes,function(a,b)return a.pitch<b.pitch end)
    local best,cost=0,math.huge
    for split=0,#g.notes do
      local c=0
      for j,n in ipairs(g.notes) do
        local h=j<=split and "L" or "R"
        c=c+math.abs(n.pitch-(h=="L" and L or R))
        if n.hand and n.hand~=h then c=c+1000 end
        if h=="L" and n.pitch>71 or h=="R" and n.pitch<48 then c=c+12 end
      end
      if split>1 then c=c+math.max(0,g.notes[split].pitch-g.notes[1].pitch-12)*4 end
      if #g.notes-split>1 then c=c+math.max(0,g.notes[#g.notes].pitch-g.notes[split+1].pitch-12)*4 end
      if c<cost then best,cost=split,c end
    end
    local sums={L=0,R=0};local counts={L=0,R=0}
    for j,n in ipairs(g.notes) do
      n.hand=n.hand or (j<=best and "L" or "R")
      sums[n.hand]=sums[n.hand]+n.pitch;counts[n.hand]=counts[n.hand]+1
    end
    if counts.L>0 then L=0.63*L+0.37*sums.L/counts.L end
    if counts.R>0 then R=0.63*R+0.37*sums.R/counts.R end
  end
end
-- Viterbi simplificado para dedos de linhas monofônicas.
-- Custo de extensão, passagem de polegar, repetição e cruzamento.
local function fingering(gs,h)
  if #gs==0 then return end
  local dp,prev={},{}
  for i,g in ipairs(gs) do
    dp[i]={};prev[i]={}
    local p=(h=="R" and g.high or g.low)
    g.rep=p
    for f=1,5 do
      local cost=math.huge;local chosen=3
      if i==1 then cost=math.abs(f-3)*0.5
      else
        local d=(p-gs[i-1].rep)*(h=="R" and 1 or -1)
        for old=1,5 do
          local jump=math.abs(d);local fd=f-old
          local c=math.abs(jump-2.0*math.abs(fd))*0.35
          if d==0 then c=c+(f==old and 0.8 or 0.2)
          elseif d*fd<0 then c=c+((f==1 or old==1) and 0.7 or 4.0)
          elseif fd==0 then c=c+2.5 end
          if jump>7 then c=c*0.45+0.3*math.abs(f-3) end
          if gs[i].t-gs[i-1].t>0.4 then c=c*0.5 end
          c=c+dp[i-1][old]
          if c<cost then cost,chosen=c,old end
        end
      end
      dp[i][f]=cost;prev[i][f]=chosen
    end
  end
  local f=1
  for j=2,5 do if dp[#gs][j]<dp[#gs][f] then f=j end end
  for i=#gs,1,-1 do
    gs[i].finger=f
    f=prev[i][f]
  end
  for _,g in ipairs(gs) do
    table.sort(g.notes,function(a,b)return a.pitch<b.pitch end)
    for j,n in ipairs(g.notes) do
      if #g.notes==1 then n.finger=g.finger
      else
        local f0=round(1+(j-1)*4/math.max(1,#g.notes-1))
        n.finger=h=="R" and f0 or 6-f0
      end
    end
  end
end
-- Segmentos por pausa local, salto, mudança de textura, ou frase métrica.
-- Não depende de silêncio de dois compassos.
local function gestures(gs)
  local out={};local curr=nil
  for i,g in ipairs(gs) do
    local prev=gs[i-1]
    local gap=prev and g.t-prev.t or math.huge
    local leap=prev and math.abs(g.rep-prev.rep) or 0
    local bar=math.floor(g.qn/4+0.0001)
    local new=not curr or gap>0.38 or (leap>=12 and gap>0.105)
    if curr then
      local first=curr[1]
      if g.qn-first.qn>2.05 and #curr>=4 then new=true end
      if #curr>=12 then new=true end
      if math.floor(first.qn/4+0.0001)~=bar and #curr>=3 then new=true end
      if prev and #prev.notes>=2 and #g.notes==1 and gap>0.17 and #curr>=4 then new=true end
    end
    if new then curr={};out[#out+1]=curr end
    curr[#curr+1]=g
  end
  return out
end
-- Modelo expressivo: redistribui IOIs, preservando primeiro/último ataque.
-- Notas fortes têm ataque adiantado; dedos fracos e polegar não recebem
-- jitter branco independente. Fadiga por dedo é leve e recupera no repouso.
function M.perform(notes,opt)
  opt=opt or {};local P=profiles[opt.profile or "romantic_virtuoso"] or profiles.romantic_virtuoso
  local strength=clamp(tonumber(opt.strength) or 0.8,0,1.5)
  local rand=rng(opt.seed);local change=0;local stats={gestures=0,fast_gestures=0,max_shift_ms=0,notes=0,skipped=0,collisions=0}
  local valid={}
  for _,n in ipairs(notes) do
    assert(n.t and n.e and n.qn and n.pitch and n.vel and n.chan and n.e>n.t,"invalid note")
    n.nt=n.t;n.ne=n.e;n.nv=n.vel
    if not n.muted then valid[#valid+1]=n end
  end
  if strength==0 then return notes,stats end
  hands(valid)
  for _,h in ipairs({"L","R"}) do
    local hn={} for _,n in ipairs(valid) do if n.hand==h then hn[#hn+1]=n end end
    local gs=groups(hn,0.018);fingering(gs,h)
    local segs=gestures(gs);local fatigue={0,0,0,0,0};local last_time=gs[1] and gs[1].t or 0
    for _,seg in ipairs(segs) do
      stats.gestures=stats.gestures+1
      local count=#seg;local start=seg[1].t;local ending=seg[count].t
      local mean=count>1 and (ending-start)/(count-1) or 1
      local fast=count>=3 and mean<0.245
      if fast then stats.fast_gestures=stats.fast_gestures+1 end
      local peak_idx=1
      for i,g in ipairs(seg) do if h=="R" and g.high>=seg[peak_idx].high or h=="L" and g.low<=seg[peak_idx].low then peak_idx=i end end
      -- Inverse acceleration through a run: preserve the total duration exactly.
      local shift={0};local weights,total={},0
      local dir=(seg[count].rep-seg[1].rep)>=0 and 1 or -1
      for i=1,count-1 do
        local q=(i-.5)/(count-1)
        local dt=seg[i+1].t-seg[i].t
        local shape=0.60*math.cos(2*pi*q)+0.33*dir*math.sin(2*pi*q)
        local leap=math.abs(seg[i+1].rep-seg[i].rep)
        if leap>5 then shape=shape+0.23 end
        if seg[i+1].finger==1 and seg[i].finger>=3 then shape=shape+0.18 end
        local amp=fast and P.push or P.push*0.48
        local w=dt*clamp(1+amp*strength*shape,0.65,1.35)
        weights[i]=w;total=total+w
      end
      local accum=0
      for i=2,count do
        accum=accum+weights[i-1]
        shift[i]=(total>0 and (ending-start)*accum/total or 0)-(seg[i].t-start)
      end
      for i,g in ipairs(seg) do
        local q=count>1 and (i-1)/(count-1) or .5
        local elapsed=math.max(0,g.t-last_time);last_time=g.t
        for f=1,5 do fatigue[f]=fatigue[f]*math.exp(-elapsed/1.8) end
        local prev=seg[i-1];local nxt=seg[i+1]
        local io=nxt and nxt.t-g.t or prev and g.t-prev.t or .25
        local push=math.sin(pi*q)
        local peak=math.exp(-((i-peak_idx)/math.max(1,count*.30))^2)
        local env=(P.curve*(peak-.35)+3*math.sin(pi*q)-4*(i==count and count>2 and 1 or 0))
        local local_phase=(g.qn%4)/4
        env=env+2*math.sin(2*pi*local_phase)
        local low,high=g.low,g.high
        -- Chord voicing inside each hand: upper melodic note, quieter inner notes,
        -- bass foundation, and deliberate rolled attack with small max span.
        for j,n in ipairs(g.notes) do
          local f=n.finger or 3
          local work=math.max(0,(n.vel-75)/52)
          fatigue[f]=clamp(fatigue[f]+work*0.12,0,1)
          if n.target then
            local roll=0
            if #g.notes>1 then
              local fraction=(j-1)/math.max(1,#g.notes-1)
              roll=P.roll*strength*fraction*(fast and .65 or 1.3)
            end
            local bias=h=="L" and -0.006 or 0.003
            local noise=(rand()-.5)*0.004
            local finger_bias=({0.001,-0.001,-0.0005,0.0025,0.003})[f]
            local swing=0
            local frac=n.qn%1
            if P.swing>0 and math.abs(frac-.5)<.07 and n.bpm then
              swing=(60/n.bpm)*P.swing
            end
            local delta=shift[i]+strength*(push*(bias+finger_bias+noise)+roll+swing)
            local lim=math.min(0.045,math.max(0.005,io*.22))
            delta=clamp(delta,-lim,lim)
            n.nt=math.max(opt.min_time or 0,n.t+delta)
            local voicing=0
            if h=="R" then
              voicing=(n.pitch==high and P.melody or P.inner)
              if fast and i~=peak_idx then voicing=voicing-5 end
            else
              voicing=(n.pitch==low and P.bass or P.inner)-4
            end
            local finger_vel=({1,0,1,-2,-3})[f]
            local accent=(i==peak_idx and count>=3 and 5 or 0)
            n.nv=round(clamp(n.vel+strength*(env+voicing+finger_vel+accent-fatigue[f]*P.fatigue+(rand()-.5)*2.8),1,127))
            -- Distinguish legato from written staccato; don't lengthen all notes indiscriminately.
            local dur=n.e-n.t
            local written_ratio=dur/math.max(io,.03)
            local newdur=dur
            if nxt and #g.notes==1 and #nxt.notes==1 and fast then
              local nextt=nxt.t+shift[i+1]
              local distance=math.abs(nxt.rep-g.rep)
              local gap=nextt-n.nt
              if written_ratio>.55 and distance<=7 and distance>0 then
                newdur=gap+strength*P.legato
              elseif written_ratio>.42 and written_ratio<=.55 then
                newdur=gap*clamp(written_ratio+0.05*strength,.30,.78)
              else
                newdur=math.min(dur,gap*0.82)
              end
            elseif written_ratio>.65 and h=="R" then newdur=dur*(1+0.045*strength)
            elseif h=="L" and #g.notes>1 then newdur=dur*(1+0.025*strength) end
            if nxt and math.abs(nxt.rep-g.rep)>9 and fast then newdur=math.min(newdur,math.max(.02,nxt.t+shift[i+1]-n.nt-.012)) end
            n.ne=math.max(n.nt+0.012,n.nt+newdur)
            if opt.max_time then n.ne=math.min(n.ne,opt.max_time);n.nt=math.min(n.nt,n.ne-.012) end
            stats.notes=stats.notes+1
          end
        end
      end
    end
  end
  -- Preserve all original notes, including nonselected notes; never delete duplicates.
  -- Resolve collisions by adjusting only targeted notes, retaining existing overlaps if impossible.
  local pitches={}
  for _,n in ipairs(notes) do local k=key(n);pitches[k]=pitches[k] or {};table.insert(pitches[k],n) end
  for _,ns in pairs(pitches) do
    table.sort(ns,cmp)
    for i=1,#ns-1 do
      local n,r=ns[i],ns[i+1]
      if (n.target or r.target) and n.e<=r.t+0.0001 then
        if n.nt>=r.nt-0.004 then
          if n.target then n.nt=n.t end
          if r.target then r.nt=r.t end
        end
        if n.ne>r.nt-0.003 then
          if n.target and r.nt-0.003>n.nt+0.010 then n.ne=r.nt-0.003
          elseif r.target and n.ne+0.003<r.e-0.012 then r.nt=n.ne+0.003
          else
            if n.target then n.nt=n.t;n.ne=n.e end
            if r.target then r.nt=r.t;r.ne=r.e end
            stats.collisions=stats.collisions+1
          end
        end
      end
    end
  end
  -- Final validation: never change the original unselected notes.
  for _,n in ipairs(notes) do
    if not n.target then n.nt=n.t;n.ne=n.e;n.nv=n.vel
    elseif n.ne<=n.nt or n.nt<0 then n.nt=n.t;n.ne=n.e;n.nv=n.vel;stats.skipped=stats.skipped+1 end
    if n.target then stats.max_shift_ms=math.max(stats.max_shift_ms,math.abs(n.nt-n.t)*1000) end
  end
  return notes,stats
end
-- Optional CC64: harmonic-bass changes cause pedal release/re-engagement.
-- Use actual controls (not artificial note extensions). Only allowed for full take.
function M.pedal(notes,opt)
  opt=opt or {};local by={}
  for _,n in ipairs(notes) do
    if n.target and not n.muted then by[n.chan]=by[n.chan] or {};by[n.chan][#by[n.chan]+1]=n end
  end
  local cc={}
  local function add(chan,t,value) cc[#cc+1]={chan=chan,t=math.max(0,t),value=value} end
  for chan,ns in pairs(by) do
    local gs=groups(ns,0.020);local lastbass=nil;local lastped=-1e9
    for i,g in ipairs(gs) do
      local bass=nil
      for _,n in ipairs(g.notes) do if n.hand=="L" and (not bass or n.pitch<bass) then bass=n.pitch end end
      local boundary=(math.abs(g.qn-math.floor(g.qn+.5))<.10)
      if bass and (lastbass==nil or (bass%12~=lastbass%12 and (boundary or g.t-lastped>.32))) and g.t-lastped>.20 then
        local period=gs[i+1] and gs[i+1].t-g.t or .35
        local depth=period<.14 and 60 or 82
        add(chan,g.t-.025,0);add(chan,g.t+.035,depth)
        lastbass=bass;lastped=g.t
      end
    end
    local last=0 for _,n in ipairs(ns) do last=math.max(last,n.ne or n.e) end
    add(chan,math.min(last+.08,opt.max_time or math.huge),0)
  end
  table.sort(cc,function(a,b)return a.t<b.t end)
  return cc
end
-- REAPER adapter. Use action list > MIDI Editor > Load ReaScript.
function M.reaper_main(r)
  local editor=r.MIDIEditor_GetActive()
  local take=editor and r.MIDIEditor_GetTake(editor)
  if not take or not r.TakeIsMIDI(take) then r.ShowMessageBox("Abra um item MIDI no editor.","Piano Humanizer v7",0);return end
  local _,count,cccount=r.MIDI_CountEvts(take)
  local notes={};local selected=false
  for i=0,count-1 do
    local ok,sel,muted,s,e,ch,p,v=r.MIDI_GetNote(take,i)
    if ok then
      local t=r.MIDI_GetProjTimeFromPPQPos(take,s)
      local finish=r.MIDI_GetProjTimeFromPPQPos(take,e)
      local qn=r.MIDI_GetProjQNFromPPQPos(take,s)
      local measure=r.MIDI_GetPPQPos_StartOfMeasure(take,s)
      local bqn=r.MIDI_GetProjQNFromPPQPos(take,measure)
      local tempo=r.TimeMap2_GetDividedBpmAtTime(0,t)
      if finish>t then
        notes[#notes+1]={idx=i,t=t,e=finish,qn=qn,bar_qn=bqn,chan=ch,pitch=p,vel=v,selected=sel,muted=muted,bpm=tempo}
        if sel then selected=true end
      end
    end
  end
  if #notes==0 then r.ShowMessageBox("Sem notas validas.","Piano Humanizer v7",0);return end
  local defaults="ballad,65,2026,0"
  local ok,input=r.GetUserInputs("Piano Humanizer v7.1",4,"Profile (ballad/classical/jazz/etc.),Intensity (0-150),Seed (integer),Rebuild sustain (0/1)",defaults)
  if not ok then return end
  local profile,s,seed,pedal=input:match("^%s*([^,%s]+)%s*,%s*([^,%s]+)%s*,%s*([^,%s]+)%s*,%s*([^,%s]+)%s*$")
  profile=profile and profile:lower()
  s=tonumber(s)
  seed=math.tointeger(tonumber(seed) or 0.5)
  if not profile or not profiles[profile] or not s or s~=s or s<0 or s>150 or not seed or (pedal~="0" and pedal~="1") then
    r.ShowMessageBox("Use a listed profile, intensity 0-150, an integer seed, and 0 or 1 for pedal.","Piano Humanizer",0)
    return
  end
  if s==0 then return end
  local all=true
  for _,n in ipairs(notes) do n.target=not n.muted and (not selected or n.selected);if not n.target then all=false end end
  local replace=pedal=="1"
  if replace and not all then r.ShowMessageBox("Recriar pedal requer todas as notas nao silenciadas selecionadas. Nenhuma alteracao feita.","Piano Humanizer v7",0);return end
  local item=r.GetMediaItemTake_Item(take)
  local start=r.GetMediaItemInfo_Value(item,"D_POSITION")
  local ending=start+r.GetMediaItemInfo_Value(item,"D_LENGTH")
  local opt={profile=profile,strength=tonumber(s)/100,seed=tonumber(seed),min_time=math.max(0,start),max_time=ending}
  local result,stats=M.perform(notes,opt)
  local generated=replace and M.pedal(result,opt) or nil
  local pedal_channels={}
  for _,c in ipairs(generated or {}) do pedal_channels[c.chan]=true end
  local success,blob=r.MIDI_GetAllEvts(take,"")
  if not success then r.ShowMessageBox("Falha ao salvar backup MIDI.","Piano Humanizer v7",0);return end
  r.Undo_BeginBlock2(0);r.PreventUIRefresh(1);r.MIDI_DisableSort(take)
  local done,err=xpcall(function()
    for _,n in ipairs(result) do
      if n.target then
        local st=r.MIDI_GetPPQPosFromProjTime(take,n.nt)
        local en=r.MIDI_GetPPQPosFromProjTime(take,n.ne)
        assert(r.MIDI_SetNote(take,n.idx,n.selected,n.muted,st,math.max(st+1,en),n.chan,n.pitch,n.nv,true))
      end
    end
    if generated then
      for i=cccount-1,0,-1 do
        local ok,sel,muted,ppq,msg,ch,msg2,msg3=r.MIDI_GetCC(take,i)
        if ok and msg==176 and msg2==64 and pedal_channels[ch] then assert(r.MIDI_DeleteCC(take,i)) end
      end
      for _,c in ipairs(generated) do
        assert(r.MIDI_InsertCC(take,false,false,r.MIDI_GetPPQPosFromProjTime(take,c.t),176,c.chan,64,c.value))
      end
    end
  end,debug.traceback)
  if not done then r.MIDI_SetAllEvts(take,blob) end
  r.MIDI_Sort(take);r.PreventUIRefresh(-1);r.UpdateArrange()
  r.Undo_EndBlock2(0,"Piano Humanizer v7.1 - "..profile,-1)
  if not done then r.ShowMessageBox("Alteracoes revertidas:\n"..tostring(err),"Piano Humanizer v7",0);return end
  r.ShowMessageBox(string.format("Perfil: %s\nNotas processadas: %d\nGestos: %d (%d rapidos)\nDeslocamento maximo: %.1f ms\nAndamento e notas preservados.\nCC64: %s",profile,stats.notes,stats.gestures,stats.fast_gestures,stats.max_shift_ms,replace and "recriado" or "preservado"),"Piano Humanizer v7.1",0)
end
if reaper then M.reaper_main(reaper) end
return M
