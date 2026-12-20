// CHIMERA control/{score,articulators}.rs and voice/{human_voice,human_airway}.rs.
// Control-rate targets only. The pressure/velocity solve and every sound source run in Faust.
import { Tract, bodyOf, smooth } from './tract.mjs';
import { topology } from './topology.mjs';
export { bodyOf };
const { min,max,PI,sin,cos,acos,abs,sqrt,round,trunc }=Math;
const clamp=(x,l,h)=>min(h,max(l,x));
const tiny=x=>abs(x)<1e-30 ? 0 : x;
export const ARTIC_KEYS=['jaw','tbX','tbY','ttX','ttY','ttCurl','root','lipAp','lipProt','lipWidth','labiodental','velum','larynx','epilarynx','ventricular','lateral','dorsum'];
const controls=ARTIC_KEYS.concat('abduction','closure','breath','f0','vibrato');
const specs=[
  [-.1,2.6,10], [1,4.8,12], [4.8,9.2,12], [3.5,8,13], [5,10.8,13],
  [0,1,9], [-1,1,9], [-.4,2.4,11], [-.2,1.5,11], [0,1,11], [0,1,10],
  [-.25,1.4,12], [-1.6,1.6,8], [0,1,6], [0,1,6], [0,1,10], [0,1,9]
];
const omega=specs.map(p=>2*PI*p[2]);
const neutral=[.6,2.9,6.85,6.45,7.3,0,0,.7,.2,.5,0,-.15,0,0,0,0,0];
function restTip(target,a){
  const angle=-a.jaw/9.84, dx=6.45-(-2.5),dy=7.35-10.5;
  target.ttX=-2.5+dx*cos(angle)-dy*sin(angle)+.3*(a.tbX-neutral[1]);
  target.ttY=10.5+dx*sin(angle)+dy*cos(angle)+.35*(a.tbY-neutral[2]);
}
function activation(g,t){
  if(t<=g.t0-g.rampIn || t>=g.t1+g.rampOut) return 0;
  if(t<g.t0) return .5-.5*cos(PI*((t-(g.t0-g.rampIn))/max(1e-6,g.rampIn)));
  if(t>g.t1) return .5+.5*cos(PI*((t-g.t1)/max(1e-6,g.rampOut)));
  return 1;
}
function label24(s='') {
  let result='', bytes=0;
  for(const ch of s || ''){
    const cp=ch.codePointAt(0);
    bytes+=cp<128 ? 1 : cp<2048 ? 2 : cp<65536 ? 3 : 4;
    if(bytes>24) break;
    result+=ch;
  }
  return result;
}
const endOf=g=>g.t1+g.rampOut+(g.releaseHold??0);
const noiseSpec=()=>({src:0,fwd:0,bwd:0,gain:0,distance:0});

export class Geometry {
  constructor(sampleRate=48000,bodyMix={}) {
    const {fs,m,nPh,nOr,nTr}=topology(sampleRate,bodyMix);
    this.nPh=nPh; this.nOr=nOr; this.nTr=nTr;
    this.dt=64*m/fs;
    this.body=bodyOf(bodyMix);
    this.tract=new Tract(this.body);
    this.clock=0; this.maxPenetration=.1;
    this.artic=Object.fromEntries(ARTIC_KEYS.map((key,i)=>[key,neutral[i]]));
    restTip(this.artic,this.artic);
    this.target={...this.artic}; this.effective={...this.artic}; this.tipFree=true;
    this.v=new Float64Array(17); this.speed=new Float64Array(17).fill(1);
    this.values=new Float64Array(22); this.weights=new Float64Array(22); this.speeds=new Float64Array(22);
    this.score=[]; this.dropped=0;
    this.scoreControls={abduction:0,closure:0,breath:0,breathWeight:0,f0Score:0,f0Weight:0,vibrato:0,vibratoWeight:0,hasScore:0};
    this.phAreas=new Float64Array(nPh); this.phMin=new Float64Array(nPh);
    this.orAreas=new Float64Array(nOr); this.orMin=new Float64Array(nOr);
    this.base=[this.phAreas.slice(),this.orAreas.slice(),this.phMin.slice(),this.orMin.slice()];
    this.keepJet=this.keepTooth=1;
    this.raw=[this.phAreas.slice(),this.orAreas.slice(),this.phMin.slice(),this.orMin.slice()];
    this.noise=[]; this.constriction=noiseSpec(); this.teeth=noiseSpec();
    this.tract.compute(this.artic);
    this.commit(0);
  }
  setArtic(patch,tipFree) {
    if(tipFree!==undefined && tipFree!==null) this.tipFree=!!tipFree;
    for(let i=0;i<17;i++){
      const key=ARTIC_KEYS[i], x=patch[key];
      if(Number.isFinite(x)) this.target[key]=clamp(x,specs[i][0],specs[i][1]);
    }
  }
  schedule(gestures,lead=0,replace=false) {
    const off=this.clock+lead;
    if(replace) this.stopSpeech();
    for(let j=0;j<min(4000,gestures.length);j++){
      if(this.score.length>=16384) { this.dropped++; continue; }
      const g=gestures[j], targets=g.targets;
      const indices=[], nums=[];
      for(let i=0;i<22;i++){
        const x=targets[controls[i]];
        if(Number.isFinite(x)) { indices.push(i); nums.push(x); }
      }
      this.score.push({...g,t0:g.t0+off,t1:g.t1+off,label:label24(g.label),indices,nums});
    }
    return off;
  }
  stopSpeech() { this.score.length=0; }
  release(tag) {
    const t=this.clock;
    let n=0;
    for(let j=0;j<this.score.length;j++){
      const g=this.score[j];
      if(g.tag===tag){
        if(t<=g.t0-g.rampIn) continue;
        if(g.t1>t){
          if(t<g.t0){
            const u=acos(clamp(2*activation(g,t)-1,-1,1))/PI;
            g.t0=g.t1=t-u*max(1e-6,g.rampOut);
          } else g.t1=t;
        }
      }
      this.score[n++]=g;
    }
    this.score.length=n;
  }
  active() {
    const labels=[];
    for(const g of this.score) {
      if(g.label && g.label!=='breath' && g.label!=='pitch' && activation(g,this.clock)>0) labels.push(g.label);
      if(labels.length===4) break;
    }
    return labels;
  }
  blend() {
    const {clock:t,score,dt,values:a,weights:w,speeds,scoreControls:s}=this;
    s.hasScore=+(score.length>0);
    a.fill(0); w.fill(0); speeds.fill(1);
    for(let j=0;j<score.length;j++){
      const g=score[j], gs=g.speed??0;
      const speedActive=gs!==0 && t>=g.t0-g.rampIn && t<=endOf(g);
      const act=activation(g,t);
      if(act<=0 && !speedActive) continue;
      const weight=act*g.strength;
      for(let q=0;q<g.indices.length;q++){
        const i=g.indices[q];
        if(speedActive) speeds[i]=max(speeds[i],gs);
        if(act>0){ w[i]+=weight; a[i]+=weight*g.nums[q]; }
      }
    }
    for(let i=0;i<22;i++) a[i]=w[i]>0 ? a[i]/w[i] : 0;
    s.abduction=a[17]*clamp(w[17]/2,0,1);
    s.closure=max(0,a[18]*clamp(w[18]/2,0,1));
    s.breath=a[19]; s.breathWeight=w[19];
    s.f0Score=a[20]; s.f0Weight=w[20];
    s.vibrato=a[21]; s.vibratoWeight=w[21];
    if(score.length && trunc(t*10)!==trunc((t-dt)*10)) {
      let n=0;
      for(let j=0;j<score.length;j++) if(endOf(score[j])>t-.2) score[n++]=score[j];
      score.length=n;
    }
  }
  articulate() {
    const {artic,target,effective,v,dt,weights,speeds,values}=this;
    if(this.tipFree) restTip(target,artic);
    for(let i=0;i<17;i++){
      const k=ARTIC_KEYS[i], weight=weights[i];
      let goal=target[k], speed=this.speed[i];
      if(weight>0) {
        if(k==='velum') goal+=min(1,weight/2)*(values[i]-goal);
        else goal=(goal*.05+values[i]*weight)/(.05+weight);
        speed*=speeds[i];
      }
      goal=effective[k]=clamp(goal,specs[i][0],specs[i][1]);
      const x=artic[k],w=omega[i]*speed;
      v[i]+=(w*w*(goal-x)-2*w*v[i])*dt;
      const next=x+v[i]*dt;
      artic[k]=goal===0 ? tiny(next) : next;
      v[i]=tiny(v[i]);
    }
  }
  enforce(contact,i) {
    const {artic,v}=this,k=this.body.scale,lim=-this.maxPenetration*k;
    if(!(contact.d<lim)) return false;
    const depth=lim-contact.d, x=ARTIC_KEYS[i], y=ARTIC_KEYS[i+1];
    const sx=(artic[x]>.5 ? 1/.86 : 1)/k, sy=1/k;
    artic[x]+=contact.x*depth*sx;
    artic[y]+=contact.y*depth*sy;
    const vn=v[i]*contact.x/sx+v[i+1]*contact.y/sy;
    if(vn<0) {
      v[i]-=vn*contact.x*sx;
      v[i+1]-=vn*contact.y*sy;
    }
    return true;
  }
  step() {
    this.blend();
    this.articulate();
    this.clock+=this.dt;
    const t=this.tract.compute(this.artic);
    const tip=this.enforce(t.contactTip,3);
    const body=this.enforce(t.contactBody,1);
    this.keepJet=this.keepTooth=1;
    if(tip||body) {
      // apply() registers the pre-contact jet before reapply() corrects the
      // pose. Both passes slew from the same baseline. A missing (src,fwd)
      // pair in either list breaks the corresponding filter's memory.
      const b=this.base;
      b[0].set(this.phAreas); b[1].set(this.orAreas);
      b[2].set(this.phMin); b[3].set(this.orMin);
      this.commit(this.dt);
      const src=this.noise[0]?.src, f=this.noise[0]?.fwd, teeth=this.noise[1]?.fwd;
      this.phAreas.set(b[0]);this.orAreas.set(b[1]);
      this.phMin.set(b[2]);this.orMin.set(b[3]);
      t.compute(this.artic);
      this.commit(this.dt);
      const j=this.noise[0], q=this.noise[1];
      if(j)this.keepJet=+(j.src===src&&(j.fwd===f||j.fwd===teeth));
      if(q)this.keepTooth=+(q.src===src&&(q.fwd===f||q.fwd===teeth));
    } else this.commit(this.dt);
    return this;
  }
  commit(dt) {
    const {tract:t,raw,phAreas,orAreas,phMin,orMin}=this;
    this.phLen=t.phLen; this.orLen=t.orLen; this.velumPort=t.velumPort;
    if(dt>0){
      t.resample(raw[0],raw[1],raw[2],raw[3]);
      const lips=max(0,trunc(this.nOr*(1-(t.lipS-t.teethS)/t.orLen)));
      this.slew(phAreas,phMin,raw[0],raw[2],Infinity,dt);
      this.slew(orAreas,orMin,raw[1],raw[3],lips,dt);
    } else t.resample(phAreas,orAreas,phMin,orMin);
    this.updateNoise();
  }
  slew(areas,mins,raw,rawMin,lips,dt) {
    const k=this.body.scale,k2=k*k, open=45*k2, seal=5*k2, lo=.03*k2, hi=.4*k2, lip=7*k2;
    for(let i=0;i<areas.length;i++){
      for(let j=0;j<2;j++){
        const out=j ? mins : areas, old=out[i], next=j ? rawMin[i] : raw[i];
        if(next>old){
          const rate=i<lips ? open : lip+(open-lip)*smooth(lo,2*lo,old);
          out[i]=min(next,old+(rate+40*next)*dt);
        } else {
          const u=clamp((old-lo)/(hi-lo),0,1);
          const rate=old<lo ? seal*sqrt(max(0,old)/lo) : seal+(open-seal)*u*u*(3-2*u);
          out[i]=max(next,old-(rate+40*old)*dt);
        }
      }
      mins[i]=clamp(mins[i],0,areas[i]);
    }
  }
  branch(i) {
    return this.nTr-1+(i<this.nPh ? min(i,this.nPh-2) : this.nPh-1+min(i-this.nPh,this.nOr-2));
  }
  updateNoise() {
    const {noise,phMin,orMin,nPh,nOr,phLen,orLen}=this;
    const k=this.body.scale,k2=k*k,n=nPh+nOr;
    noise.length=0;
    let area=Infinity, at=-1;
    for(let i=0;i<n;i++){
      const a=i<nPh ? phMin[i] : orMin[i-nPh];
      if(a>0 && a<area){ area=a; at=i; }
    }
    const w=at<0 ? 0 : 1-smooth(.35*k2,.9*k2,area);
    if(w<=0) return;
    const dxPh=phLen/nPh, dxOr=orLen/nOr;
    const off=max(1,round(.9*k/(at<nPh ? dxPh : dxOr)));
    const jet=this.constriction;
    jet.src=this.branch(min(at,n-2)); jet.fwd=this.branch(min(n-2,at+off)); jet.bwd=this.branch(max(0,at-off));
    jet.gain=1.364e-6*w;
    noise.push(jet);
    const s=at<nPh ? (at+.5)*dxPh : phLen+(at-nPh+.5)*dxOr;
    const distance=this.tract.teethS-s,behind=distance/k;
    const wt=smooth(1,1.5,behind)*(1-smooth(2.6,4,behind))*(1-smooth(.2*k2,.5*k2,area));
    if(wt<=1e-3) return;
    const teeth=this.teeth;
    teeth.src=jet.src; teeth.bwd=jet.bwd;
    teeth.fwd=this.branch(nPh+clamp(round((this.tract.teethS-phLen)/dxOr),0,nOr-2));
    teeth.gain=3e-6*wt; teeth.distance=distance;
    noise.push(teeth);
  }
}
