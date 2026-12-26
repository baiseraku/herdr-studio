import { chatSwitch } from "./chat_mode.js";
import { frameTheme } from "./frame.js";
import { branchButton, startGit } from "./branch_status.js";
import { serviceState, lidActive, watchLid } from "./services.js";
import { icon } from "./ui.js";
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, openOverlay, settings, theme } from "herdr";

export function startStatus(view,cx) {
  if(checking()) return;
  watchLid(view,cx);
  startGit(view,cx);
}

// The 36 pt bar leaves 5 pt above and below every hit target.
function statusItem(id) {
  return h_flex().id(id).h(26).flex_none().items_center().gap(6).text_size(12);
}

function control(view,t,mod,label,state,color,tip) {
  const isAwake=mod==="task-awake",height=isAwake?258:170;
  view.anchors??={};
  return statusItem(mod).px(8).rounded(5)
    .cursor_pointer().hover(x=>x.bg(t.hover)).tooltip(tip).accessibility_label(label+" · "+state)
    .on_mouse_down("left",e=>{view.anchors[mod]=e.bounds;})
    .on_click(()=>{
      const zoom=settings().zoom||1;
      const anchor=view.anchors[mod];
      const at=anchor?{x:anchor.x,y:Math.max(0,anchor.y-(height+8)*zoom)}:"pointer";
      openOverlay({mod:"studio",kind:"popup",frame:"none",at,width:344,height,
        props:{part:"controls",panel:isAwake?"awake":"remote"}});
    })
    .child(icon(isAwake?"awake":"tunnel",14,color===t.dim?t.muted:color))
    .when((view.barWidth||1320)>=1050,x=>x.child(div().child(label)))
    .when((view.barWidth||1320)>=780,x=>x.child(div().font_medium().text_color(color===t.dim?t.muted:color).child(state)));
}

export function status(view) {
  const t=frameTheme(theme(),settings());
  const {state,task,tunnel}=serviceState(),lid=lidActive(view.lid);
  const remote={online:"在线",connecting:"连接中",off:"关闭",missing:"未运行",error:"异常"}[state]||"未知";
  const holding=task==="holding";
  const awake=lid?"合盖保护":holding && tunnel?"远程＋任务":holding?"任务生效":tunnel?"远程生效":
    task==="waiting"?"待机":task==="starting"?"启动中":"未运行";
  return h_flex().id("studio-status").size_full().min_w(0).items_center().px(8)
    .text_size(12).text_color(t.foreground)
    .on_size_change((size,cx)=>{
      const w=size.width/(settings().zoom||1);
      if(view.barWidth!==w) {view.barWidth=w;cx.notify();}
    })
    .child(control(view,t,"aliyun-relay","远程",remote,state==="online"?t.done:state==="error"?t.blocked:t.dim,
      "Herdr 远程隧道 · "+remote+"\n点击管理隧道"))
    .child(control(view,t,"task-awake","防休眠",awake,lid||holding||tunnel?t.done:t.dim,
      "远程防休眠 · "+(tunnel?"生效":"未生效")+"\n任务防休眠 · "+(holding?"生效":task==="waiting"?"等待任务":"未运行")+"\n合盖不休眠 · "+(lid?"仅本次":"已关闭")+"\n点击管理防休眠"))
    .child(div().flex_1().min_w(0))
    .child(chatSwitch(view,t))
    .child(div().w(10).flex_none())
    .child(branchButton(view,statusItem("git-branch"),t));
}
