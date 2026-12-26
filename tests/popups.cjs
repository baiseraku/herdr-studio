const assert=require("node:assert/strict"),fs=require("node:fs");
const read=name=>fs.readFileSync("mods/"+name+".js","utf8");
const src=name=>read(name).replace(/^import .*$/gm,"").replaceAll("export default ","").replaceAll("export ","");
const style={};
const el=new Proxy({},{get:(_,method)=>value=>{style[method]=value??true;return el;}});
class NativeMenu {render(cx){assert.equal(cx,"context");return el;}}
let menu=null;
const term={address:"t8",created_ms:246,state:"live"}, actions=[];
const api={theme:()=>({popover:"base",border:"edge"}),NativeMenu,props:()=>menu,terminals:()=>[term],
  div:()=>el,h_flex:()=>el,svg:()=>el,closeOverlay:id=>actions.push(id),run:name=>actions.push(name)};
const {StudioMenu}=new Function(...Object.keys(api),src("studio/popup")+"\n"+src("studio-popup/main")+
  ";return {StudioMenu}")(...Object.values(api));
assert.equal(new StudioMenu().render("context"),el);
assert.deepEqual(style,{rounded:14,bg:"base",border_1:true,border_color:"edge",shadow_lg:true,overflow_hidden:true});
for(const tab of ["space","global","tab","pane"]) {
  menu={overlay:"popup",tab,target:{terminal:term.address}};
  const view=new StudioMenu();
  view.render("context");
  if(tab==="space" || tab==="global") assert(!style.on_click);
  else {
    assert.equal(style.id,"generate-title");
    style.on_click();
    assert.deepEqual(actions.splice(0),["popup","studio.generate-title-t8-246"]);
    delete style.on_click;
    term.created_ms++;
    view.render("context");
    assert(!style.on_click);
    term.created_ms--;
    menu.target.terminal="lab/t8";
    new StudioMenu().render("context");
    assert(!style.on_click);
  }
}
for(const menu of ["controls","branchMenu","launchMenu"])
  assert(read("studio/main").includes("popupFrame("+menu+"(this))"));
for(const file of ["studio/status","studio/branch_status","studio/side","studio-home/main"]){
  const calls=read(file).match(/openOverlay\(\{[^}]+/g);
  assert(calls.length && calls.every(c=>c.includes('frame:"none"')),file);
}
assert.equal(JSON.parse(fs.readFileSync("layouts/studio.json","utf8")).terminal_menu,"studio-menu");
console.log("Rounded Studio overlays and inherited menu rendering passed");
