import {FullVoice} from './runtime.mjs';

const descriptors={
  Pitch:[150,1,5000], Gate:[0,0,1.5], Amplitude:[.55,0,1], PitchRatio:[1,.125,8],
  VibratoRate:[6,0,20], VibratoDepth:[0,0,150]
};
const prefix='/chimera_fdtd/';
// AudioParams preserve the Studio's pitch editor, hand automation and note
// assignments. Only the new Faust module and the JS anatomy run on this thread.
class HumanProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return Object.entries(descriptors).map(([path,[defaultValue,minValue,maxValue]])=>({
      name:prefix+path,defaultValue,minValue,maxValue,automationRate:'k-rate'
    }));
  }
  constructor({processorOptions:{factory,body}}) {
    super();
    this.voice=new FullVoice(factory,sampleRate,body);
    this.gain=0;this.sleep=true;this.blocks=0;
    this.port.onmessage=({data})=>{
      const v=this.voice;
      if(data.body)v.changeBody(data.factory,data.body);
      if(data.source)v.setSource(data.source);
      if(data.artic)v.setArtic(data.artic,data.free);
      if(data.manual){v.schedule(data.manual,data.lead,data.replace);this.sleep=false;}
      if(data.release!=null)v.release(data.release);
      if(data.gestures){
        v.schedule(data.gestures,Math.max(0,data.time-currentTime),true);
        this.speaking=!data.action;this.sleep=false;
      }
      if(data.stop){v.stopSpeech();this.speaking=false;}
    };
    this.port.postMessage('ready');
  }
  process(inputs,outputs,p) {
    const y=outputs[0][0], v=this.voice;
    const gate=this.speaking?0:p[prefix+'Gate'][0];
    if(gate>0)this.sleep=false;
    // A never-used polyphonic slot costs no samples. A voice that has
    // started keeps integrating until all of its release state has decayed.
    if(this.sleep){y.fill(0);return true;}
    const f0=p[prefix+'Pitch'][0],vibratoRate=p[prefix+'VibratoRate'][0],vibratoDepth=p[prefix+'VibratoDepth'][0];
    if(f0!==v.source.f0||vibratoRate!==v.source.vibratoRate||vibratoDepth!==v.source.vibratoDepth)
      v.setSource({f0,vibratoRate,vibratoDepth});
    v.setGate(gate);
    v.setBend(p[prefix+'PitchRatio'][0]);
    v.render(y);
    const to=p[prefix+'Amplitude'][0], step=(to-this.gain)/y.length;
    for(let i=0;i<y.length;i++){this.gain+=step;y[i]*=this.gain;}
    this.gain=to;
    if(++this.blocks%16===0){
      const t=v.telemetry();
      this.port.postMessage({meter:{f0:t.f0,pLung:t.pLung,voicing:t.voicing,rms:t.outRms,
        noise:t.noiseLevel,area:t.glottalArea,flow:t.glottalFlow,artic:t.artic}});
      if(!gate&&!this.speaking&&v.geometry.score.length===0&&t.gate===0&&t.outRms===0)this.sleep=true;
    }
    return true;
  }
}
registerProcessor('tenorflow-full-faust',HumanProcessor);
