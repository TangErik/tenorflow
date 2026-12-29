import {topology} from './topology.mjs';
const cache=new Map();
export async function loadFactory(rate,body={}) {
  const {id}=topology(rate,body);
  if(!cache.has(id))cache.set(id,(async()=>{
    const get=async ext=>{
      const res=await fetch(new URL('assets/full/'+id+'.'+ext,document.baseURI));
      if(!res.ok)throw Error('Missing '+id+'. Run node full/compile.mjs '+rate+' '+(body.female||0)+' '+(body.child||0));
      return res;
    };
    const [module,meta]=await Promise.all([get('wasm').then(async r=>WebAssembly.compileStreaming && r.headers.get('Content-Type') === 'application/wasm'
      ? WebAssembly.compileStreaming(r) : WebAssembly.compile(await r.arrayBuffer())),get('json').then(r=>r.json())]);
    return {module,meta,id};
  })().catch(e=>{cache.delete(id);throw e;}));
  return cache.get(id);
}
