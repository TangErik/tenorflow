// TenorFlow Studio: the original controls drive only the full Faust worklet.
import {rate,createChimeraNode} from './studio-node.mjs';
import {defaults} from './runtime.mjs';
export function install(rack){
  rack.full=true;
  rack.contextOptions={sampleRate:rate};
  rack.createVoice=createChimeraNode;
  const source={...defaults};delete source.f0;
  let pose;
  const send=msg=>{for(const node of rack.nodes)node.port.postMessage(msg);};
  rack.setupVoice=node=>{
    node.port.postMessage({source,artic:pose,free:false});
    node.port.onmessage=({data})=>{
      if(data.meter&&node===rack.nodes[0]){
        rack.liveArtic=data.meter.artic;
      }
    };
  };
  rack.sendPose=artic=>{pose={...artic};send({artic:pose,free:false});};
  rack.say=(unit,time)=>{
    const node=rack.nodes[rack.assignments.indexOf('speech')];
    let offset=0;
    const gestures=[];
    for(const part of unit.parts){
      for(const g of part.gestures){
        // The pitch editor has already sampled the planner's F0 into PitchRatio.
        // Avoid applying its contour twice. Preserve all breath and oral targets.
        const {f0,...targets}=g.targets;
        if(Object.keys(targets).length)gestures.push({...g,targets,t0:g.t0+offset,t1:g.t1+offset});
      }
      offset+=part.end;
    }
    rack.liveArtic=null;
    node.port.postMessage({time,gestures});
  };
  rack.stopPhrase=()=>send({stop:true});
}
