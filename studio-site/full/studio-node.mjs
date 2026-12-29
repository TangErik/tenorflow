import {loadFactory} from './browser.mjs';
import {topology} from './topology.mjs';

const worklets=new WeakMap();
export const body={female:0,child:0};
export const rate = [32000,44100,48000].find(x=>x===Number(new URLSearchParams(location.search).get('rate')))??48000;
export async function createChimeraNode(ctx) {
  if(!ctx.audioWorklet)throw Error('AudioWorklet needs localhost or HTTPS');
  if (!worklets.has(ctx)) {
    const registration = ctx.audioWorklet.addModule(new URL("full/processor-bundle.mjs",document.baseURI))
      .catch(error => {worklets.delete(ctx);throw error;});
    worklets.set(ctx,registration);
  }
  const [factory]=await Promise.all([loadFactory(ctx.sampleRate,body),worklets.get(ctx)]);
  const node=new AudioWorkletNode(ctx,'tenorflow-full-faust',{
    numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[1],processorOptions:{factory,body}
  });
  await new Promise((resolve,reject)=>{
    node.onprocessorerror=()=>reject(Error('Could not initialize the full Faust processor'));
    node.port.onmessage=({data})=>{if(data==='ready')resolve();};
  });
  node.onprocessorerror=()=>{document.getElementById('audio-error').textContent='The Faust audio processor stopped.';};
  return node;
}
export {loadFactory,topology};
