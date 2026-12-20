// CHIMERA phonetics/{inventory,planner,beatbox}.rs and control/beat_player.rs.
// Isolated vocal actions, returned as control targets relative to the request.
// Pass gestures directly to schedule(). lead includes the fitted onset latency.
import { weights } from './topology.mjs';
const latency={B:.010,t:-.005,tss:-.005,Pf:.018,K:-.0165,'^K':-.014,'!':-.007,'P!':-.001,kch:-.013,m:.0056};
export const AIR_ACTIONS=Object.freeze(Object.keys(latency));

// Only the consonants used by the ten actions. The three-valued fields are the
// male, female and child calibrations from consonantTargets.generated.json.
const inventory={
  p:[{lipAp:-.25},['lipAp']],
  m:[{lipAp:-.25},['lipAp']],
  t:[{ttX:6.25,ttY:9.68},['ttX','ttY']],
  k:[{tbX:2.3,tbY:8.35,jaw:.7},['tbY']],
  s:[{ttX:6.6,ttY:[8.788,8.794,8.806],jaw:.3},['ttX','ttY','jaw']],
  f:[{labiodental:1,lipAp:[.016,.013,.006]},['labiodental','lipAp']],
  x:[{tbX:2.3,tbY:[7.365,7.43,7.499]},['tbY']],
  'ʃ':[{ttX:5.7,ttY:[9.512,9.521,9.538],jaw:.35,lipProt:.75,lipWidth:.2},['ttX','ttY','jaw','lipProt','lipWidth']]
};
const {min,max}=Math;
export function airAction(id,bodyMix={},options={}) {
  if(!Object.hasOwn(latency,id)) throw RangeError('Unknown articulation '+id);
  const {len=.18,accent=1,f0=440*Math.pow(2,(40-69)/12),tag}=options;
  const w=weights(bodyMix),weight=w[0]+w[1]+w[2];
  function blend(v) {
    let result=0;
    for(let i=0;i<3;i++) if(w[i]>0) result+=w[i]*(Array.isArray(v)?v[i]:v);
    return result/weight;
  }
  const gestures=[];
  function add(t0,t1,rampIn,rampOut,strength,targets,speed,releaseHold) {
    const g={t0,t1,rampIn,rampOut,strength,targets,label:id};
    if(tag!=null) g.tag=tag;
    if(speed!=null) g.speed=speed;
    if(releaseHold!=null) g.releaseHold=releaseHold;
    gestures.push(g);
  }
  function oral(ipa,a,b,speed,extra={},snap=0,ramp=0,after=false) {
    const [base,keys]=inventory[ipa],dom={},sec={};
    const tg=Object.fromEntries(Object.entries(base).map(([k,v])=>[k,blend(v)]));
    Object.assign(tg,extra);
    for(const key of Object.keys(tg)) (keys.includes(key)?dom:sec)[key]=tg[key];
    const body=ipa==='k'||ipa==='x',lips=ipa==='p'||ipa==='m'||ipa==='f';
    const close=ipa==='p'||ipa==='k'||ipa==='t'||ipa==='m';
    const lead=close ? body ? .034:lips ? .019:.02 : 0;
    const early=close ? body ? .024:lips ? .022:.031 : .008;
    const sp=body ? 1+(speed-1)*.35 : speed;
    add(a-early,max(a+.01,b-lead),after ? .008:.03,ramp||(body ? .03:.018),40,dom,snap||sp,.045);
    const rampIn=after ? .008:.05;
    if((ipa==='t'||ipa==='s') && id!=='!') add(a,b,rampIn,.05,1.2,{tbX:3.2,tbY:7.4});
    const place=body ? sec.tbX : undefined;
    if(place!==undefined) delete sec.tbX;
    if(Object.keys(sec).length) add(a,b,rampIn,.05,2.2,sec);
    if(place!==undefined) add(a,b,rampIn,.05,.25,{tbX:place});
  }
  function ejective(at) {
    add(at-.012,.03,.012,.03,8,{closure:1});
    add(-.05,.004,.03,.08,40,{larynx:min(1.6,1.25+.3*accent)},3);
  }
  function blow(a,b,breath,abduction,tail) {
    add(a,b+tail+.02,.02,.03,6,{abduction});
    add(a-.01,b,.02,tail,1,{breath:breath*accent});
  }
  switch(id) {
    case 'B':
      oral('p',-.075,0,2,{jaw:.3},3.5,.01);
      ejective(-.075);
      break;
    case 't':
    case 'tss': {
      const short=id==='t', end=short ? .03:max(.09,min(.26,len*1.6));
      oral('t',-.05,0,2,{jaw:.3},3.5,.01);
      oral('s',.012,end,short?1.6:1.4,{},0,0,true);
      if(short) blow(-.03,.026,1.25,.36,.02);
      else blow(-.03,end,1.2,.4,.09);
      break;
    }
    case 'Pf':
      oral('p',-.06,0,2,{},3.5,.01);
      oral('f',.018,.08,1.6,{},0,0,true);
      blow(-.045,.075,1.7,.45,.04);
      break;
    case 'K':
      oral('k',-.08,0,2,{jaw:.35},4,.008);
      ejective(-.08);
      break;
    case '^K':
      oral('k',-.06,0,2,{jaw:.35},4,.008);
      oral('x',.012,.085,1.4,{tbY:7.35},0,0,true);
      add(-.05,.085,.02,.04,6,{abduction:.5});
      add(-.035,.085,.015,.05,2,{breath:-1.7*accent});
      break;
    case '!':
      oral('t',-.12,0,2,{},3.5,.01);
      oral('k',-.12,.035,2,{tbY:7.85,jaw:.4});
      add(-.03,.006,.04,.03,40,{dorsum:1},2);
      break;
    case 'P!':
      oral('p',-.12,0,2,{lipAp:-.08},5,.006);
      oral('k',-.12,.03,2);
      add(-.07,.004,.04,.05,40,{jaw:1.6,dorsum:1},2);
      break;
    case 'kch': {
      const end=max(.14,min(.34,len*2));
      oral('k',-.06,0,2,{},4,.008);
      oral('x',.002,.045,2,{},0,0,true);
      oral('ʃ',.025,end,1.4,{},0,0,true);
      blow(-.035,end,1.75,.45,.14);
      break;
    }
    case 'm': {
      const end=max(.06,len*.92);
      oral('m',-.03,end,1.6);
      add(-.02,end,.03,.03,4,{velum:.9});
      add(-.08,-.03,.02,.02,5,{abduction:.3});
      add(-.01,end,.02,.04,1,{breath:.95*accent});
      add(-.02,end,.015,.02,8,{f0});
    }
  }
  const lead=gestures.reduce((x,g)=>max(x,-(g.t0-g.rampIn)),0)+latency[id];
  // Transport can request absolute voice-clock times instead.
  const offset=(options.hit??lead)-latency[id];
  for(const g of gestures){
    g.t0+=offset; g.t1+=offset;
  }
  return {lead,gestures};
}
