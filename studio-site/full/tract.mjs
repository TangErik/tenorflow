// CHIMERA anatomy/geom.rs, anatomy/human.rs. MIT, see licenses/.
// All distances are cm in body coordinates. Work buffers belong to a single voice.
const { PI, min, max, cos, sin, atan2, acos, sqrt, pow, abs, hypot } = Math;
const DEG = PI / 180;
const linear = (a,b,t) => a + (b-a)*t;
const clamp = (x,lo,hi) => x<lo ? lo : x>hi ? hi : x;
export function smooth(lo, hi, x) {
  const t = clamp((x-lo)/(hi-lo),0,1);
  return t*t*(3-2*t);
}

export function bodyOf(mix = 'male') {
  if (typeof mix === 'string') mix = { female: +(mix === 'female'), child: +(mix === 'child') };
  const weight = t => Number.isFinite(t) ? clamp(t,0,1) : 0;
  const f = weight(mix.female), c = weight(mix.child), m = (1-c)*(1-f), w = (1-c)*f;
  const blend = (a,b,d) => m*a + w*b + c*d;
  return {
    name: m>=w && m>=c ? 'Adult male' : w>=c ? 'Adult female' : 'Child',
    scale: blend(1,.9,.74), pharynx: blend(1,.88,.8),
    tongueRadius: blend(2.25,2.2,2.15), lipWidth: blend(4.6,4.4,4),
    foldLength: blend(1,.67,.35), openPhase: blend(0,.13,.13)
  };
}

const point = () => ({x:0,y:0});
const dist = (a,b) => hypot(a.x-b.x,a.y-b.y);

function catmull(pts, per) {
  const result = [];
  for(let i=0;i<pts.length-1;i++){
    const p=pts[max(0,i-1)],q=pts[i],r=pts[i+1],s=pts[min(pts.length-1,i+2)];
    for(let j=0;j<per;j++) {
      const t=j/per,t2=t*t,t3=t2*t;
      const cubic = (a,b,c,d) => .5*(2*b+(-a+c)*t+(2*a-5*b+4*c-d)*t2+(-a+3*b-3*c+d)*t3);
      result.push({x:cubic(p.x,q.x,r.x,s.x),y:cubic(p.y,q.y,r.y,s.y)});
    }
  }
  result.push(pts.at(-1));
  return result;
}

class Line {
  constructor() {
    this.x = new Float64Array(256);
    this.y = new Float64Array(256);
    this.cum = new Float64Array(256);
    this.n = 0;
    this.seg = 0;
    this.s = 0;
    this.distance = 0;
  }
  push(p) {
    this.x[this.n]=p.x;
    this.y[this.n++]=p.y;
  }
  append(pts, start=0) {
    for(let i=start;i<pts.length;i++) this.push(pts[i]);
  }
  addLine(line) {
    for(let i=0;i<line.n;i++){
      this.x[this.n]=line.x[i];
      this.y[this.n++]=line.y[i];
    }
  }
  lengths() {
    const {x,y,cum,n}=this;
    for(let i=1;i<n;i++) cum[i]=cum[i-1]+hypot(x[i]-x[i-1],y[i]-y[i-1]);
  }
  // Crossing a shared vertex counts it exactly once. A tangency contributes 0 or 2 hits.
  hits(ox,oy,dx,dy,limit,out,exit) {
    const {x,y,n}=this;
    let count=0;
    let side=dx*(y[0]-oy)-dy*(x[0]-ox)>=0;
    for(let i=0;i<n-1;i++) {
      const next=dx*(y[i+1]-oy)-dy*(x[i+1]-ox)>=0;
      if(side===next) continue;
      side=next;
      const ex=x[i+1]-x[i],ey=y[i+1]-y[i],den=dx*ey-dy*ex;
      if(abs(den)<1e-15) continue;
      const t=((x[i]-ox)*ey-(y[i]-oy)*ex)/den;
      if(t>=0 && t<=limit && count<out.length) {
        out[count]=t;
        if(exit) exit[count]=+(den<0);
        count++;
      }
    }
    return count;
  }
  // Signed projection onto the oral roof. Also records arc length and nearest segment.
  project(px,py) {
    const {x,y,n,cum}=this;
    let best=Infinity, sign=1, seg=0, s=0;
    for(let i=0;i<n-1;i++){
      const ax=x[i],ay=y[i],ex=x[i+1]-ax,ey=y[i+1]-ay,l2=ex*ex+ey*ey;
      if(l2<1e-12) continue;
      const t=clamp(((px-ax)*ex+(py-ay)*ey)/l2,0,1);
      const dx=px-(ax+ex*t),dy=py-(ay+ey*t);
      const d=dx*dx+dy*dy;
      if(d<best) {
        best=d;
        sign=ex*(py-ay)-ey*(px-ax)<0 ? 1 : -1;
        seg=i;
        s=cum[i]+t*sqrt(l2);
      }
    }
    this.distance=sqrt(best); this.seg=seg; this.s=s;
    return sign*this.distance;
  }
  closest(pts, contact) {
    let best=Infinity, seg=0;
    for(let i=0;i<pts.length;i++){
      const d=this.project(pts[i].x,pts[i].y);
      if(d<best) { best=d; seg=this.seg; }
    }
    const ex=this.x[seg+1]-this.x[seg], ey=this.y[seg+1]-this.y[seg];
    const len=hypot(ex,ey)||1;
    contact.x=ey/len; contact.y=-ex/len; contact.d=best;
  }
  gapAlong(s,tongue) {
    const {x,y,cum,n}=this;
    let i=0;
    while(i+2<n && cum[i+1]<s) i++;
    const len=cum[i+1]-cum[i], u=len>1e-9 ? clamp((s-cum[i])/len,0,1) : 0;
    return tongue.gap(linear(x[i],x[i+1],u),linear(y[i],y[i+1],u));
  }
  gap(px,py) {
    const {x,y,n}=this;
    let best=Infinity, inside=false;
    for(let i=0;i<n-1;i++) {
      const ax=x[i],ay=y[i],ex=x[i+1]-ax,ey=y[i+1]-ay,l2=ex*ex+ey*ey;
      const t=l2>1e-12 ? clamp(((px-ax)*ex+(py-ay)*ey)/l2,0,1) : 0;
      const dx=px-ax-ex*t,dy=py-ay-ey*t;
      best=min(best,dx*dx+dy*dy);
      if((ay>py)!==(y[i+1]>py) && px<ax+((py-ay)*ex)/ey) inside=!inside;
    }
    return inside ? -sqrt(best) : sqrt(best);
  }
}

const list=n=>Array.from({length:n},point);

export class Tract {
  constructor(body) {
    this.body=body;
    const k=this.k=body.scale;
    this.points=list(640);
    this.top=0;
    const v=this.v=(x,y)=>{
      const q=this.points[this.top++];
      q.x=x; q.y=y; return q;
    };
    const p=this.p=(x,y)=>v((x>.5 ? .5+(x-.5)*.86 : x)*k,(y<7 ? 7-(7-y)*body.pharynx : y)*k);
    this.wall=catmull([p(-1,-1.5),p(-1.1,1.5),p(-1.2,3.6),p(-1.3,5.6),p(-1.38,7.5),p(-1.33,8.9),p(-1.05,10.1),p(-.45,10.9),p(.4,11.3)],4);
    this.pns=p(1,9.75);
    this.palate=catmull([p(1,9.6),p(1.8,9.92),p(2.7,10.18),p(3.6,10.3),p(4.4,10.25),p(5.1,10.05),p(5.7,9.72),p(6.15,9.36),p(6.5,9.05),p(6.78,8.7),p(6.98,8.3),p(7.12,7.95)],3);
    this.condyle=p(-2.5,10.5);
    this.jawRadius=dist(this.condyle,p(6.95,7.75));
    this.c1=p(2.6,6.95); this.c2=p(5,6.85);
    this.rays=Array.from({length:31},(_,i)=>{
      const t=i/30, angle=linear(180,36,t)*DEG;
      const w=t<.45 ? 0 : (t-.45)/.55, u=w*w*(3-2*w);
      return { x:linear(this.c1.x,this.c2.x,u), y:linear(this.c1.y,this.c2.y,u), dx:cos(angle), dy:sin(angle), angle };
    });
    this.mark=this.top;
    this.roof=new Line(); this.outer=new Line(); this.inner=new Line(); this.outline=new Line();
    this.tmp=new Float64Array(64); this.cross=new Float64Array(64); this.exit=new Uint8Array(64);
    this.vel=list(11); this.root=list(9); this.arc=list(32); this.blade=list(7); this.under=list(6);
    this.lower=list(7); this.upper=list(7); this.tipPts=list(7);
    this.contactTip={x:0,y:-1,d:1}; this.contactBody={x:0,y:-1,d:1};
    this.grid=Array.from({length:64},()=>({x:0,y:0,ox:0,oy:0,d:0,area:0,s:0,region:0}));
    this.count=0;
    this.epiLen=2.4*k*body.pharynx;
    this.velumPort=0; this.phLen=0; this.orLen=0; this.lipS=0; this.teethS=0;
  }
  fan(ox,oy,dx,dy,out) {
    const {k,inner,cross,exit,tmp}=this;
    const n=inner.hits(ox,oy,dx,dy,out+1.5*k,cross,exit);
    for(let j=1;j<n;j++){
      const t=cross[j],e=exit[j]; let i=j;
      while(i>0 && cross[i-1]>t) { cross[i]=cross[i-1]; exit[i]=exit[i-1]; i--; }
      cross[i]=t; exit[i]=e;
    }
    let i=0, start;
    if(n && exit[0]) { start=cross[0]; i=1; }
    else {
      let d=2.5*k;
      const nb=inner.hits(ox,oy,-dx,-dy,d,tmp);
      for(let j=0;j<nb;j++) d=min(d,tmp[j]);
      start=-d;
    }
    let tissue=0;
    while(i<n && cross[i]<out) {
      if(exit[i]) { i++; continue; }
      tissue+=min(i+1<n ? cross[i+1] : out+1.5*k,out)-cross[i];
      i+=2;
    }
    return start+tissue;
  }
  measure(ox,oy,dx,dy,limit,fan,region) {
    const {k,tmp,outer,inner}=this;
    const n=outer.hits(ox,oy,dx,dy,limit,tmp);
    if(!n) return null;
    let out=Infinity;
    for(let i=0;i<n;i++) out=min(out,tmp[i]);
    let start=-Infinity;
    if(fan) start=this.fan(ox,oy,dx,dy,out);
    else {
      const end=out+1.5*k;
      const ni=inner.hits(ox,oy,dx,dy,end,tmp);
      for(let j=0;j<ni;j++) if(tmp[j]<end) start=max(start,tmp[j]);
      if(start===-Infinity) start=max(0,out-3.5*k);
    }
    const g=this.grid[this.count++], d=min(start,out);
    g.region=region;
    g.d=max(0,out-start);
    g.ox=ox+dx*out; g.oy=oy+dy*out;
    g.x=linear(ox+dx*d,g.ox,.5); g.y=linear(oy+dy*d,g.oy,.5);
    return g;
  }
  compute(a) {
    this.top=this.mark;
    const { k,p,v,body,wall,condyle,palate,pns,vel,root,arc,blade,under,upper,lower,outer,inner,roof,outline,tipPts }=this;
    const lar=a.larynx*k;
    const angle=-clamp(a.jaw,-.2,3)*k/this.jawRadius;
    const sn=sin(angle),cs=cos(angle);
    const jaw=(x,y)=>{
      const q=p(x,y),dx=q.x-condyle.x,dy=q.y-condyle.y;
      return v(condyle.x+dx*cs-dy*sn,condyle.y+dx*sn+dy*cs);
    };
    const interpolate=(a,b,t)=>v(linear(a.x,b.x,t),linear(a.y,b.y,t));
    const atHeight=(a,b,y)=>interpolate(a,b,clamp((y-a.y)/max(1e-9,b.y-a.y),0,1));
    const add=(a,dx,dy)=>v(a.x+dx,a.y+dy);
    const polar=(a,r,theta)=>add(a,r*cos(theta),r*sin(theta));

    // Pharyngeal wall and velum, joined at the moving port window.
    const aperture=clamp(a.velum/1.2,0,1), theta=(194+46*aperture)*DEG;
    for(let i=0;i<=10;i++){
      const s=i/10, sag=sin(s*PI)*k*(.3*aperture-.12), th=(.48-.2*s)*k;
      const center=polar(pns,2.8*k*s,theta);
      const q=add(center,-sin(theta)*th,-sag+cos(theta)*th), u=s/.35;
      vel[i]=u<1 ? interpolate(q,palate[0],(1-u)*(1-u)) : q;
    }
    outer.n=0; roof.n=0;
    const windowY=vel[10].y-.3*k;
    for(let i=0;i<wall.length;i++){
      if(wall[i].y<windowY){ outer.push(wall[i]); continue; }
      if(i) outer.push(atHeight(wall[i-1],wall[i],windowY));
      break;
    }
    for(let i=10;i>=0;i--) roof.push(vel[i]);
    roof.append(palate,1);
    roof.lengths();
    outer.addLine(roof);
    const prot=clamp(a.lipProt,-.2,1.6)*k, spread=clamp(a.lipWidth,0,1);
    const yMid=(7.85-.3*a.jaw)*k, lab=clamp(a.labiodental,0,1), ap=a.lipAp*k;
    const lipX=p(8.15+.12*(1-spread),0).x+prot*.95;
    const incisor=palate[palate.length-1];
    let ul=v(lipX-.15*k,yMid+ap*.35+lab*.35*k), ll=v(lipX-.25*k,yMid-ap*.65);
    if(lab>0){
      ll=interpolate(ll,add(incisor,.05*k,-max(ap,-.1)),lab);
      ul=interpolate(ul,add(incisor,.55*k,.45*k),lab*.7);
    }
    const ulBase=p(7.32,8.35);
    cubic(ulBase,add(ulBase,.3*k+prot*.4,.05*k),add(ul,-.35*k,.12*k),ul,upper);
    outer.append(upper);

    // Tongue root, tangent arc, blade and floor. Dorsum depression expands a sealed pocket.
    const radius=body.tongueRadius*k, b=p(a.tbX,a.tbY), neutral=p(2.9,6.85);
    const vallecula=add(p(.75,3.3),.45*(b.x-neutral.x)+a.root*k,.3*(b.y-neutral.y)+.55*lar);
    const epiBase=add(p(.3,2.4),0,lar);
    const epiTip=add(p(0,4.5),.35*(vallecula.x-.75*k),lar*.8+.15*(b.y-neutral.y));
    const rearAngle=200*DEG,rear=polar(b,radius,rearAngle),h=dist(vallecula,rear)/3;
    cubic(vallecula,add(vallecula,.08*k,h),add(rear,-sin(rearAngle)*h,cos(rearAngle)*h),rear,root);
    let tip=p(a.ttX,a.ttY);
    const d=dist(tip,b);
    if(d<radius*1.05) tip=add(b,(tip.x-b.x)/(d||1)*(radius*1.05),(tip.y-b.y)/(d||1)*(radius*1.05));
    let frontAngle=atan2(tip.y-b.y,tip.x-b.x);
    const tipDist=dist(tip,b);
    if(tipDist>radius*1.0001) frontAngle+=acos(radius/tipDist);
    while(frontAngle>rearAngle) frontAngle-=2*PI;
    while(frontAngle<rearAngle-2*PI) frontAngle+=2*PI;
    for(let i=0;i<32;i++) arc[i]=polar(b,radius,rearAngle+((frontAngle-rearAngle)*i)/31);
    const front=arc[31],halfBlade=dist(front,tip)*.5,curl=clamp(a.ttCurl,0,1);
    const ctrl=add(add(front,sin(frontAngle)*halfBlade,-cos(frontAngle)*halfBlade),0,(.18+.5*curl)*k);
    quadratic(front,ctrl,tip,blade);
    if(a.dorsum>0) {
      const dip=q=>{
        const u=(q.x-b.x)/max(1e-6,tip.x-b.x);
        if(u>0 && u<1) { const w=sin(PI*pow(u,.8)); q.y+=-a.dorsum*.9*k*w*w; }
      };
      for(let i=0;i<arc.length;i++) dip(arc[i]);
      for(let i=1;i<blade.length-1;i++) dip(blade[i]);
    }
    const fren=jaw(5.7,6.15);
    quadratic(tip,add(tip,-.3*k-curl*.4*k,-.6*k),fren,under);
    const floor1=jaw(6.2,6.25),floor2=jaw(6.45,6.55),llBase=jaw(7.12,7.45);
    cubic(llBase,add(llBase,.25*k+prot*.3,-.05*k),add(ll,-.3*k,-.12*k),ll,lower);
    inner.n=0;
    inner.push(epiBase); inner.push(epiTip);
    const yRoot=epiTip.y+.05*k;
    const back=i=>i<root.length ? root[i] : arc[i-root.length+1];
    const backN=root.length+arc.length-1;
    let start=0;
    while(start<backN && back(start).y<=yRoot) start++;
    if(start===backN) start=backN-1;
    else if(start) inner.push(atHeight(back(start-1),back(start),yRoot));
    if(start<root.length){ inner.append(root,start); inner.append(arc,1); }
    else inner.append(arc,start-root.length+2);
    inner.append(blade,1); inner.append(under,1);
    inner.push(floor1); inner.push(floor2);
    inner.push(jaw(6.72,7.15)); inner.push(jaw(6.95,7.75)); inner.push(llBase);
    inner.append(lower);

    this.count=0;
    const epiTop=p(0,0).y+lar+this.epiLen;
    for(let i=0;i<12;i++) this.measure(4.6*k,linear(epiTop+.12*k,this.c1.y,i/12),-1,0,9*k,false,1);
    let split=-1;
    for(let i=0;i<this.rays.length;i++) {
      const ray=this.rays[i];
      const oral=split>=0 || ray.angle<=150*DEG;
      const g=this.measure(ray.x,ray.y,ray.dx,ray.dy,8*k,true,oral?2:1);
      if(g && oral && split<0) split=this.count-1;
    }
    const teeth=this.count;
    const x0=incisor.x+.03*k, x1=max(x0+.3*k,min(ul.x,ll.x)-.04*k);
    for(let i=0;i<6;i++){
      const x=linear(x0,x1,i/5), g=this.measure(x,4*k,0,1,8*k,false,3);
      if(g && x>ll.x) {
        const face=min(ll.y-(x-ll.x)*4/3,g.oy);
        const open=smooth(.7,1,lab)*smooth(0,.1*k,x-ll.x);
        const y=linear(face,g.oy-3.5*k,open);
        g.d=g.oy-y; g.y=linear(y,g.oy,.5);
      }
    }
    // Both constraints are evaluated on the same frame, before either projection.
    for(let i=0;i<5;i++) tipPts[i]=blade[i+2];
    tipPts[5]=under[1]; tipPts[6]=under[2];
    roof.closest(tipPts,this.contactTip);
    roof.closest(arc,this.contactBody);
    outline.n=0;
    outline.append(root); outline.append(arc,1); outline.append(blade,1); outline.append(under,1);
    outline.push(floor1); outline.push(floor2); outline.push(root[0]);
    this.contacts();
    const edge=min(ul.x,ll.x), rl=.6*k, hand=smooth(0,.5,lab);
    const gap=hand>=1 ? Infinity : ap+.3*k*hand/(1-hand);
    const width=(1.1+(body.lipWidth-1.1)*spread)*k;
    const {grid,count}=this;
    for(let i=0;i<count;i++){
      const g=grid[i];
      if(g.region===3 && g.x>=incisor.x){
        const dx=max(0,edge-g.x);
        g.d=min(g.d,max(0,gap+(dx*dx)/(2*rl)));
      }
      const power=pow(g.d,1.4);
      if(g.region===1) g.area=2*power;
      else if(g.region===2) g.area=linear(2.6*power,1.6*power,smooth(0,.4*k,g.x-tip.x));
      else g.area=linear(2*power,PI/4*g.d*width,clamp((g.x-incisor.x)/(.45*k),0,1));
    }
    for(let i=1;i<count-1;i++) grid[i].area=min(grid[i].area,1.35*max(grid[i-1].area,grid[i+1].area));
    let length=this.epiLen;
    for(let i=0;i<count;i++){
      const g=grid[i];
      if(a.lateral>0 && g.region>=2 && dist(g,tip)<1.4*k) g.area=max(g.area,a.lateral*.35*k*k);
      if(i) length+=dist(g,grid[i-1]);
      g.s=length;
    }
    this.teethS=grid[min(teeth,count-1)].s; this.lipS=length;
    this.phLen=grid[split>0 ? split : 12].s; this.orLen=length-this.phLen;
    this.velumPort=max(0,a.velum)*k*k;
    this.vent=.95*(1-.75*clamp(a.ventricular,0,1));
    this.epi=linear(1.9,.35,clamp(a.epilarynx,0,1));
    return this;
  }
  contacts() {
    const {k,roof,outline,grid,count}=this;
    const press=1-smooth(-.06*k,0,min(this.contactTip.d,this.contactBody.d));
    const half=.1*k*(1+press), length=roof.cum[roof.n-1];
    for(let i=0;i<count;i++){
      const g=grid[i];
      roof.project(g.ox,g.oy);
      const on=1-smooth(.15*k,.25*k,roof.distance);
      if(on<=0) continue;
      let d=outline.gap(g.ox,g.oy);
      if(d-half-roof.distance<=.6*k) {
        for(let j=-2;j<=2;j++) {
          if(j!==0) d=min(d,roof.gapAlong(clamp(roof.s+j*.5*half,0,length),outline));
        }
      }
      const w=(1-smooth(.15*k,.6*k,d))*on;
      const cap=(1-smooth(.45*k,.6*k,d))*on;
      if(w<=0 && cap<=0) continue;
      const pos=max(0,d), middle=linear(g.d,min(g.d,pos),cap);
      g.d=linear(middle,pos,w);
    }
  }
  epilarynx(u) {
    return u<.3 ? 1.3 : u<.5 ? this.vent : min(linear(1.2,this.epi,(u-.5)/.5),this.epi);
  }
  areaAt(s) {
    const {grid,epiLen,k}=this;
    if(s<=epiLen){
      const u=s/epiLen, r=.03;
      let area=this.epilarynx(u);
      const step=u<.4 ? .3 : .5;
      if(abs(u-step)<r) area=linear(this.epilarynx(step-r),this.epilarynx(step+r),(u-(step-r))/(2*r));
      const flare=.1*epiLen;
      return s<=epiLen-flare ? area*k*k : linear(area*k*k,grid[0].area,(s-(epiLen-flare))/flare);
    }
    if(s<=grid[0].s) return grid[0].area;
    let lo=0, hi=this.count-1;
    if(s>=grid[hi].s) return grid[hi].area;
    while(hi-lo>1) {
      const m=(lo+hi)>>1;
      if(grid[m].s<=s) lo=m; else hi=m;
    }
    const t=(s-grid[lo].s)/max(1e-9,grid[hi].s-grid[lo].s);
    return linear(grid[lo].area,grid[hi].area,t);
  }
  fill(s0,s1,out,mins) {
    const {grid,count}=this;
    const n=out.length, d=(s1-s0)/n;
    let gi=0;
    for(let i=0;i<n;i++) {
      let inv=0,mn=Infinity;
      for(let j=0;j<8;j++) {
        const area=this.areaAt(s0+d*(i+(j+.5)/8));
        mn=min(mn,area);
        if(area<=1e-5) break;
        inv+=1/area;
      }
      const a0=s0+d*i,a1=s0+d*(i+1)+(i===n-1 ? 1e-6 : 0);
      while(gi<count && grid[gi].s<a0) gi++;
      for(let q=gi;q<count && grid[q].s<=a1;q++) mn=min(mn,grid[q].area);
      out[i]=mn<=1e-5 ? 0 : 8/inv;
      mins[i]=min(mn,out[i]);
    }
  }
  resample(phAreas,orAreas,phMin,orMin) {
    this.fill(0,this.phLen,phAreas,phMin);
    this.fill(this.phLen,this.lipS,orAreas,orMin);
  }
}

function cubic(p,q,r,s,pts) {
  for(let i=0;i<pts.length;i++){
    const t=i/(pts.length-1),u=1-t,a=u*u*u,b=3*u*u*t,c=3*u*t*t,d=t*t*t;
    pts[i].x=a*p.x+b*q.x+c*r.x+d*s.x;
    pts[i].y=a*p.y+b*q.y+c*r.y+d*s.y;
  }
}
function quadratic(p,q,r,pts) {
  for(let i=0;i<pts.length;i++) {
    const t=i/(pts.length-1),u=1-t;
    pts[i].x=u*u*p.x+2*u*t*q.x+t*t*r.x;
    pts[i].y=u*u*p.y+2*u*t*q.y+t*t*r.y;
  }
}
