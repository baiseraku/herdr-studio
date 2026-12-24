const fs=require("node:fs");
const assert=require("node:assert/strict");
const ids=new Map(),labels=[],paths=[],textStyles=new Map();
function widget() {
  const props={text:[]};
  const node=new Proxy({}, {get:(_,method)=>(...args)=>{
    if(method==="when" && args[0]) args[1](node);
    if(method==="id") ids.set(args[0],props);
    if(method==="child" && typeof args[0]==="string") {
      textStyles.set(args[0],props);
      labels.push(args[0]);
      props.text.push(args[0]);
    }
    if(method==="transition") (props.transitions??={})[args[0]]=args[1];
    if(method!=="text") props[method]=args[0];
    return node;
  }});
  return node;
}
const env={div:widget,h_flex:widget,v_flex:widget,theme:()=>({blocked:"amber"}),
  svg:path=>{paths.push(path);return widget();}};
function load(file,names,extra={}) {
  const bindings={...env,...extra};
  const code=fs.readFileSync("mods/studio/"+file+".js","utf8")
    .replace(/^import .*$/gm,"").replaceAll("export ","");
  return new Function(...Object.keys(bindings),code+";return {"+names+"}")(...Object.values(bindings));
}
const ui=load("ui","glyphs,icon,action,header");
ui.icon("wait",14,"working").id("spinner");
assert.equal(ids.get("spinner").spin,1000);
assert.equal(paths.at(-1),"mods/studio/icons/loader-circle.svg");
ui.icon("blocked",14).id("blocked");
assert.equal(ids.get("blocked").spin,undefined);
const calls=[];
let activeCard=null,dark=true;
const {rail}=load("motion","rail",{...ui,settings:()=>({dark}),theme:()=>({accent:"#b2d8e2"}),
  shared:()=>({active:activeCard}),run:command=>calls.push(command)});
const layout=JSON.parse(fs.readFileSync("layouts/studio.json","utf8"));
for(const terminal of [false,true]) {
  const view={},cx={notify(){},stop_propagation(){}};
  const card=terminal?"terminal":"preview";
  const panel=layout.children[0].children.find(n=>n.id===(terminal?"terminal-rail":"preview"));
  assert.equal(panel.padding,0);
  const render=()=>{
    rail(view,terminal);
    const hit=ids.get("open-"+card),highlight=ids.get(card+"-highlight");
    assert.equal(hit.on_mouse_move,undefined);
    assert.equal(hit.hover,undefined);
    assert.equal(highlight.rounded,panel.radius);
    assert("inset_0" in highlight);
    assert.equal(highlight.bg,"#b2d8e2");
    assert(!("child" in highlight));
    assert.deepEqual(Object.keys(highlight.transitions),["opacity"]);
    return {hit,opacity:highlight.opacity};
  };
  const idle=render();
  assert.equal(idle.opacity,0);
  idle.hit.on_hover(true,cx);
  const hot=render();
  assert(hot.opacity>0 && hot.opacity<0.25);
  dark=false;
  const day=render();
  assert(day.opacity>0 && day.opacity<hot.opacity);
  dark=true;
  hot.hit.on_hover(false,cx);
  assert.equal(render().opacity,0);
  idle.hit.on_hover(true,cx);
  render().hit.on_click({},cx);
  assert.equal(render().opacity,0);
  assert.equal(calls.pop(),"studio.open-"+card);
  activeCard=card;
  render().hit.on_hover(true,cx);
  assert.equal(render().opacity,0);
  activeCard=null;
}
const formats=load("formats","fileGlyph,fileIcon,extensions,exactNames,tests",{
  ...ui,image:path=>{paths.push(path);return widget();}
});
ui.fileIcon=formats.fileIcon;
const values=Object.values(ui.glyphs);
assert.equal(new Set(values).size,values.length,"A glyph is assigned to multiple roles");
const shapes=new Set();
for(const name of values) {
  const svg=fs.readFileSync("mods/studio/icons/"+name+".svg","utf8");
  assert.match(svg,/viewBox="0 0 24 24"/);
  assert.match(svg,/stroke="currentColor"/);
  assert.match(svg,/stroke-width="1.75"/);
  assert.doesNotMatch(svg,/<script|<image|href=|foreignObject/i);
  const shape=svg.split(/<svg[^>]*>/)[1];
  assert(!shapes.has(shape),"Duplicate shape "+name);
  shapes.add(shape);
}
const formatsDir="mods/studio/formats/";
const files=new Set([formats.extensions,formats.exactNames,formats.tests].flatMap(Object.values));
for(const asset of files) {
  const svg=fs.readFileSync(formatsDir+asset+".svg","utf8");
  assert.match(svg,/viewBox=/);
  assert.doesNotMatch(svg,/<script|<image|href=|foreignObject/i);
}
for(const [ext,asset] of Object.entries(formats.extensions)) {
  assert.equal(formats.fileGlyph("/a.b/File."+ext.toUpperCase()),asset);
}
for(const group of ["py js ts tsx swift go rs java r jl cpp", "png jpg gif svg heic webp",
  "rds h5ad h5seurat h5 mtx bam fastq fasta vcf", "ppt pptx doc docx pdf xls xlsx csv tsv"]) {
  const icons=group.split(" ").map(ext=>fs.readFileSync(formatsDir+formats.fileGlyph("a."+ext)+".svg","utf8"));
  assert.equal(new Set(icons).size,icons.length);
}
for(const [filename,asset] of [
  ["README.md","readme"],["data.H5AD","h5ad"],["cells.Rds","rds"],["data.FASTQ.gz","fastq"],
  ["table.csv.gz","csv"],["analysis.Rmd","rmd"],["slides.PPTX","slide-x"],[".env.local","tune"],
  ["f.pdf","pdf"],["sample.test.js","test-js"],["LICENSE.txt","license"],["package-lock.json","npm"]
]) assert.equal(formats.fileGlyph(filename),asset,filename);
assert.equal(formats.fileGlyph("a.constructor"),undefined);
paths.length=labels.length=0;
formats.fileIcon("unknown.XYZ",16);
assert.deepEqual(labels,["XY"]);
formats.fileIcon("doc.md",18,true);
assert.deepEqual(paths,["mods/studio/icons/folder.svg"]);
const {sources,createPair}=load("sources","sources,createPair",ui);
const {documentStrip}=load("documents","documentStrip",ui);
const {fileRows}=load("changes","fileRows",ui);
const {toolbar}=load("files","toolbar",{...ui,editable:()=>true,rich:/\.md$/,html:()=>false,
  live:()=>false,nameOf:p=>p});
for(const width of [210,268,640]) {
  const narrow=width<300;
  const pair=createPair("/demo",null,"t");
  const view={pair,width,s:pair.mine};
  ids.clear();labels.length=paths.length=0;
  sources(view);
  for(const [key,label] of [["mine","本地"],["remote","远程"],["changes","变更"]]) {
    const item=ids.get("source-"+key);
    assert.equal(item.accessibility_label,label);
    assert(item.tooltip);
    assert.deepEqual(item.text,narrow?[]:[label]);
  }
  assert.deepEqual(paths.map(p=>p.split("/").pop()),["hard-drive.svg","cloud.svg","git-compare.svg"]);
  const doc={path:"a.md",data:{text:""},draft:{dirty:true}};
  pair.mine.tabs=[doc,{path:"b.py"}];
  view.s=pair.mine.current=doc;
  paths.length=0;
  documentStrip(view);
  const md="mods/studio/formats/markdown.svg";
  assert(paths.includes(md),"dirty tab lost its file type");
  paths.length=0;
  view.s={limits:{}};
  labels.length=0;
  fileRows(view,"new",[{path:doc.path,kind:"?"}]);
  assert(paths.includes(md));
  assert.deepEqual(labels.filter(Boolean),["U","a.md"]);
  assert.equal(ids.get("change-new-0").tooltip,"未跟踪 · a.md");
  for(const [kind,tip] of Object.entries({U:"冲突",M:"已修改",A:"已添加",D:"已删除"})) {
    paths.length=labels.length=0;
    fileRows(view,"work",[{path:doc.path,kind}]);
    assert.deepEqual(paths,[md]);
    assert.deepEqual(labels.filter(Boolean),[kind==="U"?"!":kind,"a.md"]);
    assert.equal(ids.get("change-work-0").tooltip,tip+" · a.md");
  }
  for(const mark of "UMAD!") {
    const style=textStyles.get(mark);
    assert.deepEqual([style.font_family,style.text_size,style.font_weight,style.w],
      ["Menlo",12,700,15],mark);
    assert("text_center" in style);
  }
  view.s={path:"a.md",data:{text:""},raw:true,editor:{}};
  paths.length=0;
  toolbar(view);
  for(const id of ["send-source","edit-text","annotate","raw","external","open"]) {
    const btn=ids.get(id);
    assert(btn.tooltip && btn.accessibility_label,id);
    assert.equal(btn.text.length,narrow?0:1,id);
  }
  assert.equal(paths.length,6);
  assert(paths.every(p=>fs.existsSync(p)));
}
const page={width:420,s:{limits:{},scroll:{scroll_to_item:i=>assert.equal(i,0)}}};
const entries=Array.from({length:230},(_,i)=>({path:i+".py",kind:"?"}));
const draw=()=>fileRows(page,"new",entries,null,4);
const click=id=>ids.get(id).on_click({},{notify(){},stop_propagation(){}});
assert.equal(draw().length,5);
click("more-new");
assert.equal(draw().length,105);
click("less-new");
assert.equal(draw().length,5);
console.log(values.length+" Studio icons, "+files.size+" file icons, "+Object.keys(formats.extensions).length+" suffixes, Git states, compact and wide controls passed");
