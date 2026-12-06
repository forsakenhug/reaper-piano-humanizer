import { inspectMidi, humanizeMidi } from './engine.mjs';
self.onmessage = ({data}) => {
  const { id, action, bytes, options } = data;
  try {
    const payload=action==='inspect'?inspectMidi(bytes):humanizeMidi(bytes,options);
    self.postMessage({id,payload}, payload.bytes?[payload.bytes.buffer]:[]);
  }catch (error){
    self.postMessage({id,error:error?.message||'Could not process this MIDI.'});
  }
};
