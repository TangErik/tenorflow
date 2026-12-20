// Compile once per set of integer section counts. Continuous parameters are
// controls, including body scale and the actual internal sample rate.
export function weights(body={}) {
  const norm=x=>Number.isFinite(x)?Math.min(1,Math.max(0,x)):0;
  const f=body==='female'?1:norm(body.female),c=body==='child'?1:norm(body.child);
  return [(1-c)*(1-f),(1-c)*f,c];
}
export function topology(rate,body={}) {
  if (!Number.isFinite(rate)||rate<=0) throw RangeError('Invalid device rate');
  const [a,b,c]=weights(body),k=a+.9*b+.74*c,ph=a+.88*b+.8*c;
  const m=Math.floor(60000/rate)+1,fs=m*rate,dx=(35000/fs)/.93;
  const nTr=Math.max(6,Math.floor(12*k/Math.max(dx,.9*k)));
  const nPh=Math.max(8,Math.floor((8.7*k*(.55+.45*ph)-1.6*k)/dx));
  const nOr=Math.max(8,Math.floor((8.3*k-1*k)/dx));
  const nNa=Math.max(8,Math.floor(11.4*k/Math.max(dx,.5*k)));
  const nFo=Math.max(1,Math.min(3,Math.floor(2*k/dx)));
  const exactRate=fs>192000||!Number.isInteger(fs);
  const id=[m,nTr,nPh,nOr,nNa,nFo].join('-')+(exactRate?'-hz':'');
  return {m,nTr,nPh,nOr,nNa,nFo,id,fs,rate,exactRate};
}

export function network({nTr,nPh,nOr,nNa,nFo}) {
  const nodes=[],branches=[];
  function link(a,b,type='series') {
    const j=branches.length;
    branches.push({a,b,type,j});
    nodes[a].links.push({m:b,j,dir:-1});
    nodes[b].links.push({m:a,j,dir:1});
    return j;
  }
  function tube(kind,n,dx,area,perim=1,visc=1,wall='soft') {
    const head=nodes.length,base=branches.length;
    for(let i=0;i<n;i++) {
      const k=head+i;
      nodes.push({k,kind,dx,area:typeof area==='function'?area((i+.5)/n):area,perim,visc,wall,links:[]});
      if(i) link(k-1,k);
    }
    return {head,end:head+n-1,base};
  }
  const tr=tube('tr',nTr,'12.0*sc/'+nTr,'2.5*sc*sc',1,1,'trachea');
  const ph=tube('ph',nPh,'phDx',null,1.25),or=tube('or',nOr,'orDx',null,1.5);
  const na=tube('na',nNa,'11.4*sc/'+nNa,u=>(u<.18?2.6:u<.75?2-.6*(u-.18):u<.9?1.4:1)+'*sc*sc',3.2,2.5,'nasal');
  const fo=tube('fo',nFo,'2.0*sc/'+nFo,'0.9*sc*sc',1.3);
  const lungs=tube('lung',1,'1.0','100.0',1,1,null).head;
  const lp=link(lungs,tr.head,'lung'),gp=link(tr.end,ph.head,'glottis');
  link(ph.end,or.head);
  const vp=link(ph.end,na.head,'velum');
  link(ph.head+Math.min(nPh-1,Math.round((2.6/8.8)*nPh)),fo.head);
  const sinus=tube('sinus',1,'sinusDx','14.0*sc*sc*sc/sinusDx',1.2,1,null).head;
  link(na.head+Math.round(nNa*.45),sinus,'sinus');
  nodes[or.end].rad=true;
  nodes[na.end].rad=true;
  return {nodes,branches,tr,ph,or,na,fo,lungs,lp,gp,vp};
}
