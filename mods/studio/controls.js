import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, theme } from "herdr";
import { action, icon } from "./ui.js";
import { changeControl, lidActive, serviceState } from "./services.js";

const line=()=>div().h(1).mx(8).my(5).flex_none().bg(theme().border);
const small=(text,color)=>div().text_size(12).text_color(color||theme().muted).min_w(0)
  .truncate().tooltip(text).child(text);

function heading(view,title,state,color) {
  return h_flex().h(33).pl(8).items_center().gap(8).flex_none()
    .child(icon(view.panel==="remote"?"tunnel":"awake",17,theme().accent))
    .child(div().flex_1().text_size(15).font_semibold().child(title))
    .child(small(state,color))
    .child(action("close-control","close","","关闭",()=>closeOverlay(view.overlay)));
}

function toggle(view,kind,title,description,on,disabled=false) {
  const t=theme(),working=view.busyControl===kind;
  const control=h_flex().id("toggle-"+kind).flex_none().h(54).items_center().px(8).gap(10).rounded(6)
    .accessibility_label(title+" · "+(on?"开启":"关闭")+" · "+description);
  if(!disabled && !view.busyControl) {
    control.cursor_pointer().hover(x=>x.bg(t.hover))
      .on_click((_,cx)=>changeControl(view,kind,!on,cx));
  }
  return control.child(v_flex().flex_1().min_w(0).gap(3)
      .child(div().font_medium().text_color(disabled?t.muted:t.foreground).child(title))
      .child(small(working?"正在应用…":description,kind==="remote" && view.warning?t.blocked:t.muted)))
    .child(h_flex().w(34).h(20).p(3).rounded_full().items_center().flex_none()
      .bg(on?t.solid:t.input).when(on,x=>x.justify_end())
      .child(div().size(14).rounded_full().bg(on?t.solid_foreground:t.muted)));
}

function info(left,right) {
  return h_flex().h(26).px(8).items_center().gap(10).flex_none()
    .child(small(left).flex_none()).child(div().flex_1()).child(small(right,theme().foreground));
}

function remote(view,box,s) {
  const t=theme(),online=s.state==="online",failed=s.state==="error" || s.state==="missing";
  const label={online:"在线",off:"已关闭",connecting:"连接中",error:"连接失败",missing:"未运行"}[s.state]||"未知";
  const retry=s.enabled && s.state==="missing";
  const detail=retry?"点击重新启动隧道":online?"关闭将断开当前连接":"通过阿里云 SSH 隧道连接本机";
  return box.child(heading(view,"远程控制",label,online?t.done:failed?t.blocked:t.muted))
    .child(toggle(view,"remote","允许远程访问",view.warning||detail,s.enabled&&!retry))
    .child(line())
    .child(info("连接地址",view.endpoint||"阿里云中转"))
    .child(info("闲置防休眠",s.tunnel?"生效中":"未生效"));
}

function awake(view,box,s) {
  const t=theme(),data=view.lid,m=data?.machine;
  const active=lidActive(data),pending=data?.running && !active;
  const managed=m?.disabled && !data.running;
  const orphaned=managed && !!data?.owned;
  const task=s.task==="holding",retry=view.taskEnabled && s.task==="missing";
  const label=active?"合盖保护中":task && s.tunnel?"远程＋任务生效":task?"任务生效":s.tunnel?"远程生效":view.taskEnabled?"待机":"未开启";
  const battery=m?.ac===false && (m.percent??0)<=20;
  const unavailable=m?.closed==null || m.disabled==null || (managed && !orphaned) || battery;
  const detail=active?(m.closed?"开盖后自动关闭":"开盖或唤醒后自动关闭"):
    pending?"等待系统授权…":data===undefined?"正在读取…":orphaned?"上次合盖保护未正常恢复，点击授权恢复系统休眠":
    m?.closed==null?"未检测到笔记本上盖":
    managed?"其他程序已禁止系统休眠":battery?"电量不足，请先连接电源":"合盖息屏，开盖或唤醒后自动关闭";
  const msg=data?.message;
  const warning=view.warning || (data===null?"无法读取合盖模式":msg && msg!=="pending" && msg!=="active"?msg:null);
  const power=m?.ac===true?"外接电源":m?.ac===false?"电池":"检测中";
  const screen=m?.external?"外接屏":m?.closed?"已合盖":"内置屏";
  return box.child(heading(view,"防休眠",label,active||task||s.tunnel?t.done:t.muted))
    .child(toggle(view,"task","任务运行时",retry?"点击重新启动任务监视器":
      task?"任务进行中，结束后自动释放":"有任务时阻止闲置休眠",!!view.taskEnabled&&!retry,view.taskEnabled===undefined))
    .child(toggle(view,orphaned?"lid-restore":"lid","合盖不休眠 · 仅本次",detail,active||orphaned,!active&&!orphaned&&(pending||unavailable)))
    .child(line())
    .child(info("当前设备",power+(m?.percent!=null?" "+m.percent+"%":"")+(m?" · "+screen:"")))
    .child(info("远程防休眠",s.tunnel?"生效中":"未生效"))
    .child(div().px(8).mt(6).child(small(warning||"请保持通风，电池电量 ≤ 20% 时自动停止",warning?t.blocked:t.muted)));
}

export function controls(view) {
  const t=theme();
  const box=v_flex().w_full().h(view.panel==="remote"?170:258).p(10).bg(t.popover).text_size(13).text_color(t.foreground);
  return (view.panel==="remote"?remote:awake)(view,box,serviceState());
}
