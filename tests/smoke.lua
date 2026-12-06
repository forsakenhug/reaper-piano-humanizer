local humanizer = dofile("Piano Humanizer.lua")
local function notes()
  local out = {}
  for b = 0, 15 do
    local t = b * 0.3
    local p = ({72, 74, 76, 74, 72, 69, 71, 72})[b % 8 + 1]
    out[#out+1] = {t=t,e=t+.24,qn=b/2,chan=0,pitch=p,vel=78,bpm=100,target=b~=2 and b~=5,muted=b==5}
    if b % 4 == 0 then
      out[#out+1] = {t=t,e=t+.5,qn=b/2,chan=0,pitch=48,vel=65,bpm=100,target=true}
    end
  end
  return out
end
do
  local input=notes()
  local originals=notes()
  local a,stats=humanizer.perform(input,{profile="ballad",strength=.65,seed=2026,max_time=5})
  local b=humanizer.perform(notes(),{profile="ballad",strength=.65,seed=2026,max_time=5})
  assert(#a==#originals and stats.notes>0 and stats.max_shift_ms>0)
  local changed = 0
  for i,n in ipairs(a) do
    local o=originals[i]
    assert(n.pitch==o.pitch and n.chan==o.chan and n.t==o.t and n.e==o.e)
    assert(n.nt==b[i].nt and n.ne==b[i].ne and n.nv==b[i].nv)
    assert(n.ne>n.nt and n.nt>=0 and n.ne<=5 and n.nv>=1 and n.nv<=127)
    if not o.target or o.muted then
      assert(n.nt==o.t and n.ne==o.e and n.nv==o.vel)
    elseif n.nt~=o.t or n.ne~=o.e or n.nv~=o.vel then changed=changed+1 end
  end
  assert(changed>0)
  local zero=humanizer.perform(notes(),{strength=0})
  for i,n in ipairs(zero) do
    local o=originals[i]
    assert(n.nt==o.t and n.ne==o.e and n.nv==o.vel)
  end
end
local function mock(input, reject_write)
  local messages,deleted={},{}
  local sets, restores, sorts, refresh = 0, 0, 0, 0
  local r={
    MIDIEditor_GetActive=function()return {} end,
    MIDIEditor_GetTake=function()return {} end,
    TakeIsMIDI=function()return true end,
    MIDI_CountEvts=function()return true,2,2 end,
    MIDI_GetNote=function(_,i)return true,false,false,i*480,i*480+300,0,i==0 and 48 or 72,80 end,
    MIDI_GetProjTimeFromPPQPos=function(_,p)return p/800 end,
    MIDI_GetProjQNFromPPQPos=function(_,p)return p/480 end,
    MIDI_GetPPQPos_StartOfMeasure=function()return 0 end,
    TimeMap2_GetDividedBpmAtTime=function()return 100 end,
    GetUserInputs=function()return true,input end,
    ShowMessageBox=function(m)messages[#messages+1]=m end,
    GetMediaItemTake_Item=function()return {} end,
    GetMediaItemInfo_Value=function(_,key)return key=="D_LENGTH" and 3 or 0 end,
    MIDI_GetAllEvts=function()return true,"original midi" end,
    Undo_BeginBlock2=function()end,
    Undo_EndBlock2=function()end,
    MIDI_DisableSort=function()end,
    PreventUIRefresh=function(delta)refresh=refresh+delta end,
    MIDI_GetPPQPosFromProjTime=function(_,t)return t*800 end,
    MIDI_GetCC=function(_,i)return true,false,false,0,176,i,64,0 end,
    MIDI_DeleteCC=function(_,i)deleted[#deleted+1]=i;return true end,
    MIDI_InsertCC=function()return true end,
    MIDI_SetNote=function()sets=sets+1;return not reject_write end,
    MIDI_SetAllEvts=function(_,blob)assert(blob=="original midi");restores=restores+1;return true end,
    MIDI_Sort=function()sorts=sorts+1 end,
    UpdateArrange=function()end,
  }
  humanizer.reaper_main(r)
  return {sets=sets,messages=messages,deleted=deleted,restores=restores,sorts=sorts,refresh=refresh}
end
do
  local zero=mock("ballad,0,2026,1")
  assert(zero.sets==0 and #zero.deleted==0)
  local bad=mock("ballad,151,2.5,2")
  assert(bad.sets==0 and #bad.messages==1)
  local keep=mock("ballad,65,2026,0")
  assert(keep.sets==2 and keep.sorts==1 and keep.refresh==0 and #keep.deleted==0)
  local rebuild=mock(" ballad , 65 , 2026 , 1 ")
  assert(rebuild.sets==2 and #rebuild.deleted==1 and rebuild.deleted[1]==0)
  local failed=mock("ballad,65,2026,0",true)
  assert(failed.restores==1 and failed.sorts==1 and failed.refresh==0)
end
print("PASS: note identity, deterministic behavior, selection, ranges, input validation, per-channel sustain, rollback")
