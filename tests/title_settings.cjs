const fs=require("node:fs"),assert=require("node:assert/strict"),path=require("node:path");
const {execFileSync}=require("node:child_process");
const source=["focus","titles","title_settings"].map(name=>fs.readFileSync("mods/studio/"+name+".js","utf8"))
  .join("\n").replace(/^import .*$/gm,"").replaceAll("export ","");
const layout=JSON.parse(fs.readFileSync("layouts/studio.json"));
assert.equal(layout.options.auto_titles.kind,"switch");
assert.equal(layout.options.auto_titles.default,false);
const side=fs.readFileSync("mods/studio/side.js","utf8");
assert(side.includes('part:"settings-menu"') && !side.includes("titleControl"));
fs.mkdirSync(".cache",{recursive:true});
const root=fs.realpathSync(fs.mkdtempSync(".cache/titles-"));
const secret="private-test-value", settingsPath=path.join(root,"settings.json");
const runtime=path.join(root,"private");
const file=path.join(runtime,"titles.json");
fs.writeFileSync(settingsPath,JSON.stringify({layouts:{studio:{texture:"grain"}},zoom:1.25}));
const config=()=>JSON.parse(fs.readFileSync(settingsPath));
const options=()=>config().layouts.studio;
const state=new Map([["layout","studio"]]), clicks=new Map(),commands=[],overlays=[],closed=[],notes=[],tasks=[];
function element() {
  let id;
  const widget=new Proxy({}, {get:(_,method)=>(...args)=>{
    if(method==="id") id=args[0];
    if(method==="on_click") clicks.set(id,()=>args[0]({},cx));
    if(method==="when" && args[0]) args[1](widget);
    return widget;
  }});
  return widget;
}
const cx={spawn:fn=>tasks.push(fn(cx)),notify(){},async sleep(ms){
  assert.equal(ms,50);
  assert.equal(options().auto_titles,false);
  assert.equal(JSON.parse(fs.readFileSync(file)).endpoint,"https://third.invalid/api");
  if(++waits===2) delayed=false;
}};
const api={
  layoutOptions:()=>delayed?{auto_titles:true}:options(),appHome:()=>root,checking:()=>false,
  theme:()=>({}),div:element,h_flex:element,v_flex:element,icon:element,
  action:(id,glyph,label,tip,fn)=>{clicks.set(id,()=>fn(cx));return element();},
  Input:{new:element},InputState:{new:({value=""})=>({
    value:()=>value,set_masked(masked){this.masked=masked;},
    on(event,fn){this[event]=fn;},set_value(next){value=next;this.change?.({},cx);}
  })},
  shared:key=>state.get(key),setShared:(key,value)=>state.set(key,value),
  closeOverlay:id=>closed.push(id),openOverlay:spec=>overlays.push(spec),
  run:cmd=>commands.push(cmd),notify:msg=>notes.push(msg),
  exec:async(bin,args)=>{
    assert(!JSON.stringify(args).includes(secret));
    const stdout=execFileSync(bin,["-I","-B","mods/studio/runtime/titles.py",...args.slice(3)],
      {encoding:"utf8",env:{...process.env,STUDIO_RUNTIME_DIR:runtime}});
    assert(!stdout.includes(secret));
    return {code:0,stdout};
  },
  readTextFile:async name=>fs.readFileSync(name,"utf8"),
  writeTextFile:async(name,text,expected)=>{
    if(name===settingsPath) {
      assert.equal(expected,fs.readFileSync(name,"utf8"));
      if(conflict) throw Error("settings conflict");
    }
    else {
      assert.equal(path.dirname(name),path.join(runtime,"title-input"));
      assert.equal(expected,null);
      assert(!fs.existsSync(name));
    }
    fs.writeFileSync(name,text);
  }
};
const studio=new Function(...Object.keys(api),source+
  ";return {settingsMenu,initTitleSettings,titleSettings}")(...Object.values(api));
async function flush(){await Promise.all(tasks.splice(0));}
let view, conflict=false, delayed=false, waits=0;
async function open(){
  view={};
  studio.initTitleSettings(view,{overlay:"editor"},cx);
  await flush();
  studio.titleSettings(view);
  assert(view.titleFields.apiKey.masked);
  return view.titleFields;
}
async function save(){
  studio.titleSettings(view);
  clicks.get("titles-save")();
  await flush();
}
(async()=>{
  studio.settingsMenu("menu");
  clicks.get("herdr-settings")();
  assert.deepEqual(commands,["app.settings"]);
  clicks.get("title-settings")();
  assert.equal(overlays[0].props.part,"title-settings");
  assert.equal(overlays[0].kind,"dialog");
  const fields=await open();
  assert.equal(fields.rounds.value(),"3");
  assert.equal(fields.maxChars.value(),"16");
  clicks.get("titles-toggle")();
  await save();
  assert.match(view.formError,/地址/);
  fields.endpoint.set_value("https://api.example.invalid/v1/chat/completions");
  fields.model.set_value("tiny");
  fields.apiKey.set_value(secret);
  fields.rounds.set_value("9");
  await save();
  assert.match(view.formError,/轮数/);
  fields.rounds.set_value("5");
  fields.maxChars.set_value("0");
  await save();
  assert.match(view.formError,/长度/);
  fields.maxChars.set_value("12");
  await save();
  assert.equal(view.formError,null);
  assert.equal(closed.at(-1),"editor");
  assert.deepEqual(config(),{layouts:{studio:{texture:"grain",auto_titles:true}},zoom:1.25});
  assert.equal(fields.apiKey.value(),"");
  assert.equal(JSON.parse(fs.readFileSync(file)).apiKey,secret);
  assert.match(state.get("studio.titleRevision"),/^\d+-\d+$/);
  const edit=await open();
  assert(view.enabled);
  assert.equal(edit.rounds.value(),"5");
  assert.equal(edit.apiKey.value(),"");
  edit.endpoint.set_value("https://different.invalid/api");
  await save();
  assert.match(view.formError,/新密钥/);
  clicks.get("clear-title-key")();
  await save();
  assert.equal(JSON.parse(fs.readFileSync(file)).apiKey,"");
  const cancel=await open();
  cancel.model.set_value("discard");
  clicks.get("titles-cancel")();
  assert.equal(JSON.parse(fs.readFileSync(file)).model,"tiny");
  await open();
  clicks.get("titles-toggle")();
  await save();
  assert.equal(options().auto_titles,false);
  // Another editor can replace the API while the user only toggles the switch.
  await open();
  clicks.get("titles-toggle")();
  const nextEndpoint="https://third.invalid/api";
  fs.writeFileSync(file+".new",JSON.stringify({...JSON.parse(fs.readFileSync(file)),endpoint:nextEndpoint}),{mode:0o600});
  fs.renameSync(file+".new",file);
  await save();
  assert.match(view.formError,/配置已被修改/);
  assert.equal(options().auto_titles,false);
  await open();
  clicks.get("titles-toggle")();
  await save();
  assert.equal(options().auto_titles,true);
  const replacement=await open();
  replacement.endpoint.set_value("https://fourth.invalid/api");
  clicks.get("titles-toggle")();
  conflict=true;
  await save();
  conflict=false;
  assert.match(view.formError,/开关/);
  assert.equal(options().auto_titles,true);
  assert.equal(JSON.parse(fs.readFileSync(file)).endpoint,nextEndpoint);
  delayed=true;
  await save();
  assert.equal(waits,2);
  assert.equal(options().auto_titles,false);
  assert.equal(JSON.parse(fs.readFileSync(file)).endpoint,replacement.endpoint.value());
  assert(!JSON.stringify([notes,[...state],overlays,config()]).includes(secret));
  assert.deepEqual(fs.readdirSync(path.join(runtime,"title-input")),[]);
  console.log("Settings menu, masked key, private save, validation, clearing, cancel and native switch passed");
})().catch(e=>{console.error(e);process.exitCode=1;})
  .finally(()=>fs.rmSync(root,{recursive:true,force:true}));
