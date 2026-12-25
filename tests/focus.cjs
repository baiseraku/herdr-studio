const assert=require("node:assert/strict"),fs=require("node:fs");
const src=fs.readFileSync("mods/studio/focus.js","utf8").replace(/^import .*$/gm,"").replaceAll("export ","");
const tree=JSON.parse(fs.readFileSync("layouts/studio.json","utf8"));
const option=tree.options.card_shadow;
assert.equal(option.default,"terminal");
for(const key of ["terminal","preview"]) {
  const active=key==="terminal"?"main":"preview",rest=key==="terminal"?"preview":"main";
  assert.deepEqual(option.set[key],{[active]:{shadow:"lg"},[rest]:{shadow:null}});
}
const [sidebar,preview,main]=tree.children[0].children;
for(const card of [preview,main]) assert.equal(card.shadow,undefined);
const config={zoom:1,layouts:{other:{options:true},studio:{compact:false}}};
let raw=JSON.stringify(config),writes=0,click,tab="a",zoom=1,fail=false;
const mocks={
  layout:()=>tree,checking:()=>false,focused:()=>({tab}),appHome:()=>"/test",
  shared:k=>k==="layout"?"studio":218*zoom,settings:()=>({zoom}),
  window:{viewport_size:()=>({height:820*zoom})},
  layoutOptions:()=>({card_shadow:JSON.parse(raw).layouts.studio.card_shadow??option.default}),
  readTextFile:async()=>raw,
  writeTextFile:async(path,text,expected)=>{
    assert.equal(path,"/test/settings.json");
    assert.equal(expected,raw);
    if(fail) throw Error("conflict");
    writes++;
    raw=text;
  }
};
const watch=new Function(...Object.keys(mocks),src+";return watchCard")(...Object.values(mocks));
const view={},tasks=[],cx={spawn:fn=>tasks.push(fn())};
const bar={on_window_mouse_up(button,handler){assert.equal(button,"left");click=handler;return bar;}};
function render(){assert.equal(watch(view,bar,cx),bar);}
function press(x,y=200){
  click({position:{x:x*zoom,y:y*zoom},local_position:{x:(x-840)*zoom,y:(y-15)*zoom}},cx);
}
async function check(name,count){
  await Promise.all(tasks.splice(0));
  assert.equal(writes,count);
  assert.equal(mocks.layoutOptions().card_shadow,name);
  const parsed=JSON.parse(raw);
  delete parsed.layouts.studio.card_shadow;
  assert.deepEqual(parsed,config);
}
(async()=>{
  render();press(1100);await check("terminal",0);
  press(420);press(560);await check("preview",1);
  press(100);press(831);press(990,810);await check("preview",1);
  press(1150,745);await check("terminal",2);
  press(410);press(1150);await check("terminal",2);
  zoom=1.5;sidebar.hidden=true;
  render();press(65);await check("preview",3);
  tab="b";render();await check("terminal",4);
  press(560);await check("preview",5);
  preview.hidden=true;render();press(450);await check("terminal",6);
  preview.hidden=false;render();
  fail=true;press(400);await check("terminal",6);
  fail=false;press(400);await check("preview",7);
  // Auto-triggered write failure trips circuit breaker instead of retrying on every render.
  let attempts=0;
  const origWrite=mocks.writeTextFile;
  mocks.writeTextFile=async(p,t,e)=>{attempts++;return origWrite(p,t,e);};
  const watch2=new Function(...Object.keys(mocks),src+";return watchCard")(...Object.values(mocks));
  const v2={};
  fail=true;preview.hidden=true;
  watch2(v2,bar,cx);await Promise.all(tasks.splice(0));
  const firstAttempts=attempts;
  assert.equal(firstAttempts,1);
  watch2(v2,bar,cx);await Promise.all(tasks.splice(0));
  assert.equal(attempts,firstAttempts);
  // Empty settings.json does not throw JSON.parse error.
  fail=false;preview.hidden=false;raw="   ";
  const watch3=new Function(...Object.keys(mocks),src+";return watchCard")(...Object.values({...mocks,layoutOptions:()=>({card_shadow:"terminal"})}));
  watch3({},bar,cx);press(400);await Promise.all(tasks.splice(0));
  assert.equal(JSON.parse(raw).layouts.studio.card_shadow,"preview");
  console.log("Native card shadows, zoom, hidden panels, fast clicks and settings conflicts passed");
})().catch(e=>{console.error(e);process.exitCode=1;});
