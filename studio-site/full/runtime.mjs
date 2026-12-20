import {Transport} from './transport.mjs';
import {Geometry} from './geometry.mjs';
import {topology,weights,network} from './topology.mjs';

export const defaults = { f0:110,glide:.06,pressure:7.2,breathiness:.15,tension:.5,
  fry:0,roughness:.1,vibratoDepth:0,vibratoRate:6,drift:5,voiced:true,brightness:.25 };
function collect(items,idx) {
  for(const entry of items) if(entry.items) collect(entry.items,idx);
  else idx[entry.label]=entry.index;
}
const env={_cos:Math.cos,_exp:Math.exp,_sin:Math.sin,_tanh:Math.tanh,_pow:Math.pow,_log:Math.log,_floor:Math.floor};
function pitch(body) {
  const w=weights(body),v=[110,205,260],i=w.indexOf(1);
  return i>=0?v[i]:Math.exp(w.reduce((s,x,j)=>s+x*Math.log(v[j]),0));
}
// An instance owns one independent double-precision Faust state and one
// articulation planner. The only operations on PCM here are sample selection
// (following Faust's FIR) and the final Float32 conversion.
export class FullVoice {
  constructor({module,meta,id},rate,body={}) {
    const cfg=this.config=topology(rate,body);
    if(id&&id!==cfg.id)throw Error('Faust network mismatch '+id+' vs '+cfg.id);
    const {nTr,nPh,nOr,fs,m}=cfg;
    this.rate=rate;this.body=body;
    this.hostPhase=0;this.transport=new Transport(this);
    const g=this.geometry=new Geometry(rate,body);
    const dsp=this.dsp=new WebAssembly.Instance(module,{env}).exports;
    const ptr=this.ptr=Math.ceil(meta.size/8)*8;
    if(meta.outputs!==4)throw Error('Rebuild the four-channel Faust module');
    const start=ptr+16, bytes=start+8*64*m*4;
    if(bytes>dsp.memory.buffer.byteLength)dsp.memory.grow(Math.ceil((bytes-dsp.memory.buffer.byteLength)/65536));
    this.samples=new Float64Array(dsp.memory.buffer,start,64*m);
    dsp.init(0,fs);
    const table=new Uint32Array(dsp.memory.buffer,ptr,4);
    this.channels=Array.from({length:4},(_,i)=>{
      table[i]=start+8*64*m*i;
      return new Float64Array(dsp.memory.buffer,table[i],64*m);
    });
    this.area=new Float32Array(4096);this.flow=new Float32Array(4096);
    this.cycles=new Uint16Array(8);
    this.gp=network(cfg).gp;
    this.cursor=this.lastPhase=this.turn=this.frameCount=this.power=this.epoch=this.sub=0;
    const idx=this.index=Object.create(null);
    collect(meta.ui,idx);
    if(cfg.exactRate)this.set("exactRate",fs);
    this.rendered=false;this.pos=0;this.rev=0;
    this.source={...defaults,f0:pitch(body)};
    const {scale,foldLength,openPhase}=g.body;
    this.set('scale',scale);this.set('foldLength',foldLength);this.set('openPhase',openPhase);
    this.set('sinusDx',Math.cbrt(14*scale*scale*scale));
    this.setSource(this.source);
    const profile=prefix=>{
      const ids=new Uint32Array(2*(nPh+nOr));
      for(let j=0;j<ids.length;j++) {
        const name=prefix+(j%2?'am':'a')+(nTr+(j>>1));
        if(idx[name]===undefined)throw Error('Missing '+name);
        ids[j]=idx[name];
      }
      return {ids,ph:idx[prefix+'phDx'],or:idx[prefix+'orDx'],port:idx[prefix+'portV']};
    };
    this.profile=profile('goal');
    this.dxMin=(35000/fs)/.97;
    this.writeGeometry(profile('base'));
    this.writeGeometry(this.profile);
    this.scoreKeys=Object.keys(g.scoreControls);
  }
  set(key,value) {
    const i=this.index[key];
    if(i===undefined)throw Error('Unknown control '+key);
    this.dsp.setParamValue(0,i,+value);
  }
  get(key){
    if(!this.rendered && /^(gl[A-Z]|level|flux|energy|areaNow|flowNow)/.test(key))return key==='glF0Now'?110:0;
    return this.dsp.getParamValue(0,this.index[key]);}
  setArtic(patch,free){this.geometry.setArtic(patch,free);}
  setGate(x){this.gate=x;this.set('gate',x);}
  setBend(x){this.bend=x;this.set('bend',x);}
  setSource(patch) {
    this.set('hasScore',+(this.geometry.score.length>0));
    for(const k in patch) if(Object.hasOwn(defaults,k)&&Number.isFinite(+patch[k])&&patch[k]!=null) {
      this.source[k]=patch[k]; this.set(k,patch[k]);
    }
    if(this.index.sourceRevision!==undefined)this.set('sourceRevision',++this.rev);
  }
  schedule(gs,lead,replace){return this.geometry.schedule(gs,lead,replace);}
  release(tag){this.geometry.release(tag);}
  stopSpeech(){this.geometry.stopSpeech();}
  get clock(){return this.geometry.clock;}
  changeBody(factory,body) {
    const next=new FullVoice(factory,this.rate,body);
    next.transport=this.transport;
    next.transport.rebase(-this.clock);
    next.transport.rewind(0);
    next.transport.voice=this;
    next.hostPhase=this.hostPhase;
    next.setSource({...this.source,f0:pitch(body)});
    next.setGate(this.gate??0);next.setBend(this.bend??1);
    next.setArtic(this.geometry.target,this.geometry.tipFree);
    Object.assign(this,next);
  }
  writeGeometry({ids,ph,or,port}) {
    const {nPh,nOr,phLen,orLen,phAreas,orAreas,phMin,orMin,velumPort}=this.geometry;
    const put=this.dsp.setParamValue;
    put(0,ph,Math.max(phLen,nPh*this.dxMin)/nPh);
    put(0,or,Math.max(orLen,nOr*this.dxMin)/nOr);
    put(0,port,Math.max(0,velumPort));
    let j=0;
    for(let i=0;i<nPh;i++){put(0,ids[j++],phAreas[i]);put(0,ids[j++],phMin[i]);}
    for(let i=0;i<nOr;i++){put(0,ids[j++],orAreas[i]);put(0,ids[j++],orMin[i]);}
  }
  control() {
    const g=this.geometry.step(),s=g.scoreControls;
    for(const k of this.scoreKeys)this.set(k,s[k]);
    this.writeGeometry(this.profile);
    const jet=g.noise[0],teeth=g.noise[1];
    this.set('keepJet',g.keepJet);this.set('keepTooth',g.keepTooth);
    this.set('src',jet?.src??-1);this.set('fw',jet?.fwd??-1);
    this.set('bw',jet?.bwd??-1);this.set('gain',jet?.gain??0);
    this.set('tooth',teeth?.fwd??-1);this.set('tgain',teeth?.gain??0);
    this.set('dist',teeth?.distance??0);
  }
  render(out,freezeGeometry=false) {
    const m=this.config.m;
    for(let i=0;i<out.length;) {
      if(!this.hostPhase)this.transport.tick();
      if(!this.pos&&!freezeGeometry)this.control();
      const n=Math.min(out.length-i,64-this.pos,128-this.hostPhase);
      this.dsp.compute(0,n*m,0,this.ptr);
      this.rendered=true;
      for(let j=m-1;j<n*m;j+=m){
        const x=this.samples[j],phase=this.channels[3][j];
        out[i++]=x;
        this.power+=x*x;
        if(phase<this.lastPhase)this.cycles[this.turn++&7]=this.cursor;
        this.lastPhase=phase;
        this.area[this.cursor]=this.channels[1][j]; this.flow[this.cursor]=this.channels[2][j];
        this.cursor=(this.cursor+1)&4095;
      }
      this.frameCount+=n;
      this.pos=(this.pos+n)&63;this.hostPhase=(this.hostPhase+n)&127;
    }
  }
  telemetry() {
    const g=this.geometry,N=g.nPh+g.nOr,n=this.frameCount*this.config.m+this.sub;
    const outRms=Math.sqrt(this.power/Math.max(1,this.frameCount));
    const pressureRms=new Float32Array(N),flow=new Float32Array(N);
    for(let j=0;j<N;j++){
      const k=j+g.nTr;
      pressureRms[j]=this.frameCount?Math.sqrt(this.get('energy'+k)/Math.max(1,Math.floor(n/4))):0;
      flow[j]=this.get('flux'+k);
    }
    this.sub=n%4;this.frameCount=this.power=0;
    this.set('epoch',++this.epoch);
    let start=this.cursor-1024,len=1024;
    if(this.turn>=3&&this.get('glVoicing')>.2) {
      const p=this.cycles[(this.turn-3)&7],span=(this.cycles[(this.turn-1)&7]-p)&4095;
      if(span>8&&span<2048){start=p;len=span;}
    }
    const scope=a=>Float32Array.from({length:256},(_,i)=>a[(start+Math.floor(i*len/256))&4095]);
    const noise=[this.get('levelG'),this.get('levelC'),this.get('levelT')];
    const noiseLevel=Math.max(...noise),noiseNode=!noiseLevel?-1:noiseLevel===noise[0]?this.gp:g.noise[0]?.src??-1;
    return {clock:g.clock,active:g.active(),artic:{...g.artic},phAreas:g.phAreas.slice(),orAreas:g.orAreas.slice(),
      phLen:g.phLen,orLen:g.orLen,velumPort:g.velumPort,f0:this.get('glF0Now'),gate:this.get('glGateNow'),
      pLung:this.get('glPressureNow'),voicing:this.get('glVoicing'),phase:this.lastPhase,
      area:this.get('areaNow'),glottalFlowNow:this.get('flowNow'),noise,noiseNode,noiseLevel,
      flow,outRms,pressureRms,glottalArea:scope(this.area),glottalFlow:scope(this.flow)};
  }
}
