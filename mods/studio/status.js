import { frameTheme } from "./frame.js";
import { branchButton, startGit } from "./branch_status.js";
import { serviceState, lidActive, watchLid } from "./services.js";
import { icon } from "./ui.js";
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, exec, home, openOverlay, settings, theme, window as host } from "herdr";

const providers = ["codex", "agy", "minimax", "deepseek"];
const names = {codex:"Codex", agy:"Antigravity", minimax:"MiniMax", deepseek:"DeepSeek"};
const units = {CNY:"¥", USD:"$"};
const percent = value => Number.isFinite(value) ? Math.round(value*10)/10+"%" : "—";
const fresh = card => card?.status==="fresh" && card.expired===false;

function stamp(utc) {
  if(!utc) return "未知";
  const d=new Date(utc);
  const pad=n=>String(n).padStart(2,"0");
  return [d.getMonth()+1,d.getDate()].map(pad).join("/")+" "+[d.getHours(),d.getMinutes()].map(pad).join(":");
}

function summary(card) {
  const windows=card.windows||[];
  const balances=(card.balances||[]).filter(b=>b.total!=null)
    .map(b=>(units[b.currency]||b.currency+" ")+b.total);
  if(balances.length) return balances.join(" · ");
  if(card.id==="agy") {
    const pairs=["gemini","claude-gpt"].map(group=>{
      const rows=windows.filter(w=>w.groupId===group);
      if(!rows.length) return null;
      const groupName=group==="gemini"?"Gemini":"Claude/GPT";
      const value=k=>percent(rows.find(w=>w.kind===k || w.id===k)?.remainingPercent);
      return groupName+"  5h "+value("5h")+"  周 "+value("weekly");
    }).filter(Boolean);
    if(pairs.length) return pairs.join("   ·   ");
  }
  return windows.map(w=>{
    const label=w.kind==="weekly"?"周":w.kind==="5h"?"5h":w.label||"";
    return label+" "+percent(w.remainingPercent);
  }).join("  ")||"—";
}

function detail(card) {
  const lines=[names[card.id]+" · "+(card.plan||"额度"),(fresh(card)?"有效":"缓存过期或不可用")+" · 采样 "+stamp(card.sampledAt)];
  for(const b of card.balances||[]) lines.push(b.currency+"  "+(b.total??"—"));
  for(const w of card.windows||[]) {
    const label=[w.groupLabel,w.label||w.id].filter(Boolean).join(" ");
    lines.push(label+"  剩余 "+percent(w.remainingPercent)+(w.resetsAt?"  ·  "+stamp(w.resetsAt)+" 重置":""));
  }
  if(card.errorCode) lines.push(card.errorCode);
  return lines.join("\n");
}

function validCards(value) {
  const record=x=>x && typeof x==="object" && !Array.isArray(x);
  const scalar=x=>x==null || ["number","string","boolean"].includes(typeof x);
  if(!Array.isArray(value)) return [];
  return value.filter(c=>record(c) && providers.includes(c.id) &&
    [c.sampledAt,c.plan,c.errorCode].every(scalar) &&
    [c.windows,c.balances].every(rows=>rows==null || (Array.isArray(rows) &&
      rows.every(row=>record(row) && Object.values(row).every(scalar)))));
}

async function readCards() {
  const sock=home()+"/Library/Application Support/Ferret/quota/read.sock";
  const commands=[
    ["/usr/bin/curl",["-q","-fsS","--noproxy","*","--max-time","2","--unix-socket",sock,"http://localhost/v1/quotas"]],
    ["/usr/bin/python3",["-I","-B","/Applications/Ferret.app/Contents/Resources/quota/reader.py"]]
  ];
  for(const [program,args] of commands) {
    try {
      const result=await exec(program,args,{timeout:3500});
      if(result.code!==0) continue;
      const data=JSON.parse(result.stdout);
      const cards=validCards(data?.cards);
      if(data?.version===1 && cards.length)
        return {cards,offline:program.endsWith("python3")};
    } catch { /* Ferret may be restarting. Try its offline reader. */ }
  }
  return {cards:[],offline:true};
}

function refresh(view,cx) {
  if(view.busy) return;
  view.busy=true;
  cx.notify();
  cx.spawn(async cx=>{
    try { view.quota=await readCards(); }
    finally { view.busy=false;if(!view.closed) cx.notify(); }
  });
}
export function startStatus(view,cx) {
  if(checking()) return;
  refresh(view,cx);
  watchLid(view,cx);
  startGit(view,cx);
  view.quotaTimer=cx.timer.every(30000,cx=>{
    if(!view.closed && host()?.visible!==false) refresh(view,cx);
  });
}

// The 36 pt bar leaves 5 pt above and below every hit target.
function statusItem(id) {
  return h_flex().id(id).h(26).flex_none().items_center().gap(6).text_size(12);
}

function separator(t) {
  return div().flex_none().w(1).h(14).mx(6).bg(t.border);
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
  const t=frameTheme(theme(),settings()),small=(view.barWidth||1320)<1230;
  const {state,task,tunnel}=serviceState(),lid=lidActive(view.lid);
  const remote={online:"在线",connecting:"连接中",off:"关闭",missing:"未运行",error:"异常"}[state]||"未知";
  const holding=task==="holding";
  const awake=lid?"合盖保护":holding && tunnel?"远程＋任务":holding?"任务生效":tunnel?"远程生效":
    task==="waiting"?"待机":task==="starting"?"启动中":"未运行";
  const cards=view.quota?.cards||[];
  const stale=cards.filter(c=>!fresh(c)).length;
  const oldest=cards.map(c=>c.sampledAt).filter(Boolean).sort()[0];
  const loading=view.busy || !view.quota;
  const failed=!cards.length || cards.some(c=>["error","unavailable"].includes(c.status));
  const color=loading?t.muted:failed?t.ansi1:stale||view.quota.offline?t.blocked:t.done;
  const note=loading?"正在读取额度":failed?"额度读取失败或不可用":view.quota.offline?"离线缓存":
    stale===cards.length?"额度已过期":stale?"部分额度过期":"额度有效";
  const tip=note+(oldest?" · 最早采样 "+stamp(oldest):"")+"\n点击重新读取 Ferret 快照";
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
    .child(separator(t))
    .child(h_flex().id("quota-strip").h(26).flex_1().min_w(0).items_center().overflow_x_scroll().gap(small?14:20)
      .child(statusItem("quota-refresh").rounded(5).px(6).hover(x=>x.bg(t.hover)).text_color(color)
        .cursor_pointer().tooltip(tip).accessibility_label("刷新额度 · "+note)
        .on_click((_,cx)=>refresh(view,cx)).child(icon("quota",14))
        .when((view.barWidth||1320)>=1050,x=>x.child(div().child("刷新"))))
      .children(providers.map(id=>cards.find(c=>c.id===id)).filter(Boolean).map(c=>
        statusItem("quota-"+c.id).tooltip(detail(c))
          .child(div().font_semibold().child((small && c.id==="agy"?"AGY":names[c.id])+(stale<cards.length && !fresh(c)?"*":"")))
          .child(div().text_color(fresh(c)?t.foreground:t.muted).child(summary(c))))))
    .child(separator(t))
    .child(branchButton(view,statusItem("git-branch"),t));
}
