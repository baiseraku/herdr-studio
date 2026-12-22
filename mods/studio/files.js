import { remoteFile, writable, saveAs, pickImports } from "./transfer.js";
import { beginEdit, editable, sendSelection } from "./edit.js";
import { annotate } from "./mark.js";
import { localFile } from "./mirror.js";
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { theme, home, exec, pickFiles } from "herdr";
import { header, icon, action, fileGlyph } from "./ui.js";
import { nameOf, rich } from "./preview.js";
import { html, live } from "./web.js";

const parent=p=>p.slice(0,p.lastIndexOf("/"))||"/";

export function initFilter(view) {
  view.filter=InputState.new({placeholder:"筛选当前文件夹"});
  view.filter.on("change",(_,cx)=>{if(view.pair && view.filter.value()) view.pair.auto=false;cx.notify();});
  view.filter.on("submit",(_,cx)=>{
    if(view.match) enter(view,view.match.path,view.match.dir,cx);
  });
}

function enter(view,path,dir,cx) {
  view.pair.auto=false;
  const s=view.s;
  view.filter.set_value("");
  if(dir) {
    s.dir=path;s.entries=null;s.limit=500;s.listError=null;
    view.watch(cx);view.list(cx);
  } else view.open(path,cx);
  cx.notify();
}

export function files(view) {
  const s=view.s,t=theme(), query=view.filter.value().trim().toLowerCase();
  const item=(path,dir,recent=false)=>{
    return h_flex().id((recent?"recent":"entry")+path).h(38).flex_none().items_center().px(10).gap(11)
      .rounded(8).cursor_pointer().hover(x=>x.bg(t.hover)).tooltip(path)
      .on_click((_,cx)=>enter(view,path,dir,cx))
      .child(icon(fileGlyph(path,dir),17,t.muted))
      .child(div().truncate().flex_1().when(dir,x=>x.font_medium()).child(nameOf(path)||"/"))
      .when(!dir && remoteFile(s),x=>x.child(action("download-"+(recent?"recent-":"")+path,
        "arrow-down","","另存到本地",cx=>saveAs(view,path,cx))))
      .when(dir,x=>x.child(icon("chevron-right",14,t.muted)));
  };
  const entries=(s.entries||[]).filter(e=>e.slice(1).toLowerCase().includes(query))
    .map(e=>({path:s.dir.replace(/\/$/,"")+"/"+e.slice(1),dir:e[0]==="d"}));
  view.match=entries[0];
  const count=s.limit||500;
  const here=!s.remote && !s.on && s.dir?.startsWith(home()+"/")?"~"+s.dir.slice(home().length):s.dir;
  const heading=text=>div().px(10).py(8).text_size(12).font_medium().text_color(t.muted).child(text);
  const result=s.listError || (!s.entries?"正在读取…"
    :query?(entries.length?"匹配 "+entries.length+" 项":"没有匹配的文件或文件夹")
    :s.total>500?"仅显示前 500 项":entries.length?(s.recent.length?"当前目录 · ":"")+entries.length+" 项":"空文件夹");
  return v_flex().flex_1().min_h(0).px(12)
    .child(h_flex().h(43).items_center().gap(4)
      .when(!!s.dir && s.dir!=="/" && (!s.remote || s.dir!==s.root),x=>x.child(action("up","arrow-up","","返回上级文件夹",cx=>enter(view,parent(s.dir),true,cx))))
      .child(div().id("location").flex_1().truncate().text_size(12).text_color(t.muted)
        .tooltip(s.dir||"请选择工作区").child(here||"请选择工作区"))
      .when(!!s.root && s.dir!==s.root,x=>x.child(action("root","folder","","返回工作目录",cx=>enter(view,s.root,true,cx))))
      .when(writable(s) && !!s.dir,x=>x.child(action("import-files",remoteFile(s)?"arrow-up":"copy",
        view.width<380?"":remoteFile(s)?"上传":"导入",remoteFile(s)?"选择本地文件上传到当前目录":"复制本地文件到当前目录",
        cx=>pickImports(view,cx))))
      .when(!s.on && !s.remote,x=>x.child(openButton(view,s))))
    .child(h_flex().h(34).flex_none().rounded(8).bg(t.chrome).border_1().border_color(t.border).gap(8).px(9).items_center()
      .child(icon("search",15,t.muted))
      .child(Input.new(view.filter).flex_1().h_full().min_w(0).text_size(13).text_color(t.foreground))
      .when(!!query,x=>x.child(action("clear","x","","清除筛选",()=>view.filter.set_value("")))))
    .child(v_flex().id("files"+s.dir+query).flex_1().min_h(0).overflow_y_scrollbar().py(9)
      .when(!query && s.recent.length>0,x=>x.child(heading("最近打开")).children(s.recent.map(p=>item(p,false,true))))
      .child(heading(result))
      .children(entries.slice(0,count).map(e=>item(e.path,e.dir)))
      .when(entries.length>count,x=>x.child(action("load-more","","显示更多 · "+count+"/"+entries.length,
        "再显示 500 项",()=>s.limit=count+500))));
}

export function toolbar(view) {
  const s=view.s,t=theme(),wide=view.width>390, controls=[];
  if(editable(s)) controls.push(action("edit-text","pencil",wide?"编辑":"",s.remote?"编辑远端文件 ⌘E":"编辑本地文件 ⌘E",cx=>beginEdit(view,cx)));
  if(s.editor && !s.diff && !s.error && !live(s) && (!rich.test(s.path) || s.raw) && s.data?.text!==undefined)
    controls.push(action("send-source","send","","发送选区和行号到 Agent",cx=>sendSelection(view,s.editor,cx)));
  if(!s.error && (!s.data?.file || s.renderedPage===s.page) && (live(s) || s.data)) controls.push(action("annotate","scan",wide && !editable(s)?(view.marking?"标注中":"标注"):"",
    "标注后粘贴到当前终端输入框",cx=>annotate(view,cx),!!view.marking));
  if(!s.diff && (rich.test(s.path) || (/\.(csv|tsv)$/i.test(s.path) && !s.on)))
    controls.push(action("raw",s.raw?"eye":"code",wide?(s.raw?"预览":"源码"):"",s.raw?"查看渲染效果":"查看源码",cx=>{
      s.raw=!s.raw;s.data=null;view.load(cx);
    },s.raw));
  if(s.agent) controls.push(action("pin",s.pin?"play":"circle-pause",wide?(s.pin?"继续":"暂停"):"",
    s.pin?"继续跟随最新文件":"暂停切换文件，当前文件仍会刷新",cx=>{
      s.pin=!s.pin;
      if(!s.pin && view.pair.pending) view.showTab("agent",cx);
    },s.pin));
  if(!s.diff && !s.on && (!s.remote || s.snapshot) && html(s.path) && !s.raw) controls.push(action("interactive",s.interactive?"circle-pause":"play",
    wide?(s.interactive?"静态":"运行"):"",s.interactive?"切换到静态正文":"使用 WebKit 运行此页面的脚本",cx=>{
      s.interactive=!s.interactive;view.load(cx);
    },!s.interactive));
  if(!s.on && (!s.remote || s.snapshot)) controls.push(action("external",html(s.path)?"external":"scan-eye","",html(s.path)?"用浏览器打开":"系统快速查看",
    cx=>cx.spawn(async()=>{
      const path=s.remote?s.snapshot:s.path;
      if(html(s.path)) await exec("/usr/bin/open",[path]);
      else await exec("/usr/bin/qlmanage",["-p",path],{timeout:600000});
    })));
  return header()
    .when(!s.agent,x=>x.child(action("files","chevron-left","","返回文件列表",cx=>{
      s.browse=true;view.watch(cx);view.list(cx);
    })))
    .child(div().id("file-name").flex_1().truncate().font_semibold()
      .tooltip(s.path).child(nameOf(s.path)))
    .children(controls)
    .when(!s.agent && !s.on && !s.remote,x=>x.child(openButton(view,s)));
}

function openButton(view,s) {
  return action("open",s.browse && view.width>=380?"":"folder",s.browse && view.width>=380?"打开文件":"","从本机选择文件",cx=>cx.spawn(async cx=>{
    view.pair.auto=false;
    const paths=await pickFiles();
    if(paths?.length && view.s===s) localFile(view,paths[0],cx);
    cx.notify();
  }));
}
