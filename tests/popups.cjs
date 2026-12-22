const assert=require("node:assert/strict"),fs=require("node:fs");
const read=name=>fs.readFileSync("mods/"+name+".js","utf8");
const src=name=>read(name).replace(/^import .*$/gm,"").replaceAll("export default ","").replaceAll("export ","");
const style={};
const el=new Proxy({},{get:(_,method)=>value=>{style[method]=value??true;return el;}});
class NativeMenu {render(cx){assert.equal(cx,"context");return el;}}
const {StudioMenu}=new Function("theme","NativeMenu",src("studio/popup")+"\n"+src("studio-popup/main")+
  ";return {StudioMenu}")(()=>({popover:"base",border:"edge"}),NativeMenu);
assert.equal(new StudioMenu().render("context"),el);
assert.deepEqual(style,{rounded:14,bg:"base",border_1:true,border_color:"edge",shadow_lg:true,overflow_hidden:true});
for(const menu of ["controls","branchMenu","launchMenu"])
  assert(read("studio/main").includes("popupFrame("+menu+"(this))"));
for(const file of ["studio/status","studio/branch_status","studio/side","studio-home/main"]){
  const calls=read(file).match(/openOverlay\(\{[^}]+/g);
  assert(calls.length && calls.every(c=>c.includes('frame:"none"')),file);
}
assert.equal(JSON.parse(fs.readFileSync("layouts/studio.json","utf8")).terminal_menu,"studio-menu");
console.log("Rounded Studio overlays and inherited menu rendering passed");
