const fs=require("node:fs"),assert=require("node:assert/strict");
const layout=JSON.parse(fs.readFileSync("layouts/studio.json"));
const option=layout.options.texture;
assert.equal(option.default,"plain");
assert(!option.set.plain);
for(const kind of ["paper","grain"]) {
  const patch=option.set[kind];
  assert.deepEqual(Object.keys(patch).sort(),["status","workspace"]);
  for(const node of Object.values(patch))
    assert.deepEqual(node,{background:{image:"backgrounds/studio-"+kind+"-v5.png",fit:"cover"}});
}

const src=fs.readFileSync("mods/studio/focus.js","utf8")
  .replace(/^import .*$/gm,"").replaceAll("export ","");
const state=new Map([["layout","studio"]]);
const pref={dark:false,theme_dark:"nordic-winter",theme_light:"nordic-winter-light"};
let raw=JSON.stringify({zoom:1.5,layouts:{studio:{card_shadow:"preview"}}});
let writes=0,conflict=true;
const pending=[];
const mocks={
  appHome:()=>"/test",settings:()=>pref,shared:key=>state.get(key),
  setShared:(key,value)=>state.set(key,value),
  layoutOptions:()=>({texture:JSON.parse(raw).layouts.studio.texture??option.default}),
  readTextFile:async()=>raw,
  writeTextFile:async(path,text,expected)=>{
    assert.equal(path,"/test/settings.json");
    if(conflict) {
      raw=raw.replace("preview","terminal");
      conflict=false;
      throw Error("changed");
    }
    assert.equal(expected,raw);
    raw=text;
    writes++;
  }
};
const sync=new Function(...Object.keys(mocks),src+";return syncTexture")(...Object.values(mocks));
const cx={spawn:fn=>pending.push(fn(cx)),sleep:async()=>{},notify(){}};
const view={};
async function render(expected,count) {
  sync(view,cx);
  sync(view,cx);
  await Promise.all(pending.splice(0));
  assert.equal(mocks.layoutOptions().texture,expected);
  assert.equal(writes,count);
  assert.equal(JSON.parse(raw).zoom,1.5);
  assert.equal(JSON.parse(raw).layouts.studio.card_shadow,"terminal");
}
(async()=>{
  await render("paper",1);
  raw=raw.replace("paper","plain");
  await render("plain",1);
  pref.dark=true;
  await render("grain",2);
  pref.theme_dark="studio-dark";
  await render("plain",3);
  pref.dark=false;
  state.set("layout","main");
  await render("plain",3);
  state.set("layout","studio");
  await render("paper",4);
  console.log("Native texture scope, manual choice, theme switches and settings conflicts passed");
})().catch(error=>{console.error(error);process.exitCode=1;});
