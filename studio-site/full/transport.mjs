// Timing interface for externally supplied articulation controls. Initially
// empty and stopped. See CHIMERA control/beat_player.rs and engine.rs.
import { AIR_ACTIONS, airAction } from './air-actions.mjs';

const MARKS=32, EPS=1e-9;
const cellOf=step=>typeof step==='string' ? {id:step} : step;
const clamp=(x,l,h)=>Math.min(h,Math.max(l,x));
export class Transport {
  static HORIZON=.2;
  static STEPS_PER_BEAT=4;
  static MAX_STEPS=256;
  static MIN_BPM=40;
  static MAX_BPM=240;
  constructor(voice) {
    this.voice=voice;
    this.cells=[];
    this.bpm=96;
    this.swing=0;
    this.playing=false;
    this.anchorTime=0;
    this.anchorStep=0;
    this.next=0;
    this.markN=new Float64Array(MARKS).fill(-1);
    this.markT=new Float64Array(MARKS);
    this.markPos=0;
    this.followEnd=null;
  }
  steps(){ return this.cells.slice(); }
  setSteps(steps) {
    this.cells=steps.slice(0,Transport.MAX_STEPS).map(cell=>cell ? Object.freeze({...cellOf(cell)}) : null);
  }
  stepDur(){ return 60/this.bpm/Transport.STEPS_PER_BEAT; }
  stepTime(n) {
    const base=this.anchorTime+(n-this.anchorStep)*this.stepDur();
    return n%2===1 ? base+this.swing*.5*this.stepDur() : base;
  }
  start(clock=this.voice.clock) {
    this.playing=true;
    this.anchorTime=clock+Transport.HORIZON;
    this.anchorStep=0;
    this.next=0;
    this.markN.fill(-1);
  }
  stop() {
    if(!this.playing) return;
    this.playing=false;
    this.voice.stopSpeech();
  }
  setPlaying(on) {
    if(on && !this.playing) this.start();
    if(!on && this.playing) this.stop();
  }
  setTempo(bpm=this.bpm,swing=this.swing) {
    const b=clamp(bpm??this.bpm,Transport.MIN_BPM,Transport.MAX_BPM);
    if(this.playing && b!==this.bpm){
      this.anchorTime+=(this.next-this.anchorStep)*this.stepDur();
      this.anchorStep=this.next;
    }
    this.bpm=b;
    this.swing=clamp(swing??this.swing,0,.6);
  }
  rebase(delta) {
    this.anchorTime+=delta;
    for(let i=0;i<MARKS;i++) this.markT[i]+=delta;
  }
  rewind(clock=this.voice.clock) {
    let first=-1, at=0;
    for(let i=0;i<MARKS;i++) {
      const n=this.markN[i];
      if(n>=0 && this.markT[i]>=clock && (first<0 || n<first)) {
        first=n; at=this.markT[i];
      }
    }
    if(first<0) return;
    this.anchorStep=first;
    this.anchorTime=at-(first%2===1 ? this.swing*.5*this.stepDur() : 0);
    this.next=first;
    for(let i=0;i<MARKS;i++) if(this.markN[i]>=first) this.markN[i]=-1;
  }
  stepAt(clock=this.voice.clock) {
    if((!this.playing && !this.following()) || !this.cells.length) return -1;
    let best=-1,time=-Infinity;
    for(let i=0;i<MARKS;i++) {
      const t=this.markT[i];
      if(this.markN[i]>=0 && t<=clock && t>time){ best=this.markN[i]; time=t; }
    }
    return best<0 ? -1 : best%this.cells.length;
  }
  mark(n,hit) {
    this.markN[this.markPos]=n;
    this.markT[this.markPos]=hit;
    this.markPos=(this.markPos+1)%MARKS;
  }
  recentHits() {
    const hits=[];
    for(let i=0;i<MARKS;i++) if(this.markN[i]>=0) hits.push([this.markN[i],this.markT[i]]);
    return hits;
  }
  tick(clock=this.voice.clock) {
    if(!this.playing || !this.cells.length) return;
    for(let guard=0;guard<64;guard++){
      const hit=this.stepTime(this.next);
      if(hit>clock+Transport.HORIZON) break;
      this.mark(this.next,hit);
      if(hit>=clock) this.stepGestures(this.next,hit);
      this.next++;
    }
  }
  stepGestures(n,hit) {
    const l=this.cells.length, cell=this.cells[n%l];
    if(!cell) return false;
    let span=1;
    while(span<l && !this.cells[(n+span)%l]) span++;
    this.hitAt(cell,hit,span*this.stepDur());
    return true;
  }
  stepBeat(n) {
    const base=n/Transport.STEPS_PER_BEAT;
    return n%2===1 ? base+this.swing*.5/Transport.STEPS_PER_BEAT : base;
  }
  // Host positions in beats. Use a half-open block so a transport loop does
  // not fire the same boundary twice. Redundant position reports are allowed.
  follow(beats,beatsEnd,bpm,delay=0,clock=this.voice.clock) {
    if(![beats,beatsEnd,bpm,delay,clock].every(Number.isFinite) ||
       !Number.isSafeInteger(Math.floor(beats*Transport.STEPS_PER_BEAT)) || bpm<=0)
      throw RangeError('Invalid host timing');
    this.bpm=bpm;
    const jumped=this.followEnd===null ||
      Math.abs(beats-this.followEnd)>Math.max(2*(beatsEnd-beats),.25/Transport.STEPS_PER_BEAT);
    if(jumped) {
      let n=Math.max(0,Math.floor(beats*Transport.STEPS_PER_BEAT)-1);
      while(this.stepBeat(n)<beats-EPS) n++;
      this.next=n;
    }
    this.followEnd=beatsEnd;
    if(!this.cells.length) return;
    const secondsPerBeat=60/bpm;
    for(let guard=0;guard<64;guard++){
      const at=this.stepBeat(this.next);
      if(at>=beatsEnd-EPS) break;
      const hit=clock+(at-beats)*secondsPerBeat+delay;
      this.mark(this.next,hit);
      this.stepGestures(this.next,hit);
      this.next++;
    }
  }
  following(){ return this.followEnd!==null; }
  stopFollowing() {
    if(!this.following()) return;
    this.followEnd=null;
    this.markN.fill(-1);
    this.voice.stopSpeech();
  }
  leadIn(id) {
    return AIR_ACTIONS.includes(id) ? airAction(id,this.voice.body,{len:.15,f0:100}).lead : 0;
  }
  gestures(step,hit,len=.18,out=[],tag) {
    const cell=cellOf(step);
    if(!cell || !AIR_ACTIONS.includes(cell.id)) return out;
    const f0=cell.f0??(cell.note==null ? undefined : 440*Math.pow(2,(cell.note-69)/12));
    const opts={f0,len,accent:cell.accent??1,tag,hit};
    const {gestures}=airAction(cell.id,this.voice.body,opts);
    for(const g of gestures) out.push(g);
    return out;
  }
  hitAt(step,hit,len=.18,tag) {
    const gs=this.gestures(step,hit,len,[],tag);
    // The list is already absolute. Cancel Geometry.schedule's clock offset
    // exactly to preserve the planner's original arithmetic order.
    if(gs.length) this.voice.schedule(gs,-this.voice.clock,false);
  }
  hit(step) {
    this.hitAt(step,this.voice.clock+this.leadIn(cellOf(step)?.id));
  }
}
