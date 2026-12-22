const assert=require('node:assert/strict'),fs=require('fs');
const src=name=>fs.readFileSync('mods/studio/'+name+'.js','utf8').replace(/^import .*$/gm,'').replaceAll('export default ','').replaceAll('export ','');
const {Studio,createPair,receive}=new Function('View','ScrollHandle','recenter','html',src('main')+src('follow')+';return {Studio,createPair,receive}')(class {},{new:()=>({})},()=>{},()=>false);
const view=new Studio(),pair=view.pair=createPair('/local',null,'t'),cx={notify(){},stop_propagation(){}};
let query='abc';
view.filter={value:()=>query,set_value:x=>query=x};
view.watch=()=>view.watched=view.s;
view.load=()=>{};view.list=()=>{};
view.s=pair.mine;
view.open('/local/a',cx);view.s.zoom=2;
pair.remote={dir:'/remote',recent:[],remote:true,browse:true};
let track;
function element(){
const handlers={};
const proxy=new Proxy(handlers,{get:(o,k)=>o[k]||((...args)=>{
if(k==='id'&&args[0]==='source-track')track=handlers;
if(k.startsWith('on_'))handlers[k]=args.at(-1);
return proxy;
})});return proxy;
}
const sources=new Function('div','h_flex','theme','icon',src('sources')+';return sources')(element,element,()=>({}),element);
view.width=510;
function slide(start,end=start){
sources(view);
const event=i=>({local_position:{x:i*160+80},bounds:{width:480},pressed_button:'left'});
track.on_mouse_down(event(start),cx);
track.on_window_mouse_move(event(end),cx);
track.on_window_mouse_up(event(end),cx);
}
slide(0,1);assert.equal(query,'');query='xyz';view.open('/remote/b',cx);
receive(view,pair,cx,'/local/c',1);assert.equal(view.s,pair.remote);
slide(2);assert.equal(view.s.path,'/local/c');assert.equal(pair.pending,null);
slide(0);assert.equal(view.s.path,'/local/a');assert.equal(view.s.zoom,2);assert.equal(query,'abc');
receive(view,pair,cx,'/local/c',2);
slide(2);assert.equal(view.watched,pair.agent);
slide(1);assert.equal(query,'xyz');assert.equal(view.s.path,'/remote/b');
slide(0);pair.remote=null;slide(1);assert.equal(view.s,pair.mine);
console.log('slider, paths, zoom, queries, pending edit, watcher, disabled remote passed');
