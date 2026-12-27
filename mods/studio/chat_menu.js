import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { hc } from "herdr";
import { action, icon } from "./ui.js";
import { chooseChat } from "./chat_mode.js";

const labels={
  model:"切换模型",effort:"思考强度",skills:"管理技能",status:"会话信息",
  compact:"压缩上下文",help:"查看帮助",resume:"恢复会话",diff:"查看变更",plan:"计划模式",
};
const commands={
  codex:["model","effort","skills","status","compact","diff","plan","resume"],
  mcode:["model","effort","skills","status","compact","help","resume"],
  agy:["model","effort","help","compact"],
};
const family=app=>app==="antigravity"?"agy":app;
const menuKeys=["down","up","tab","escape"];
export function bindMenu(cx,context) {
  cx.bind_keys(menuKeys.map(keystroke=>({keystroke,context:context+" && Suggestions > Input",
    action:"studio_hint_"+keystroke})));
}

function query(input) {
  const value=input.value(),range=input.selected_range?.()||{start:value.length,end:value.length};
  if(range.start!==range.end) return;
  const head=value.slice(0,range.start);
  const match=/^\/([\w-]*)$/.exec(head)||/(?:^|\s)\$([\w.:-]*)$/.exec(head);
  if(!match) return;
  const start=range.start-match[1].length-1;
  const end=range.start+(/^[\w.:-]*/.exec(value.slice(range.start))[0].length);
  return {value,start,end,kind:value[start],filter:match[1].toLowerCase()};
}

export function hints(a,read,cx) {
  const e=a.editor,q=query(e.input);
  if(!q || q.value===e.dismissed || e.busy || a.data.meta?.picker) return;
  const skill=q.kind==="$";
  if(skill && !e.skills && !e.fetching) {
    e.fetching=true;
    cx.spawn(async cx=>{
      try {
        const result=await read(a,a.data.token,"skills");
        e.skills=result.skills||[];
      } catch {e.skills=[];}
      finally {e.fetching=false;cx.notify();}
    });
  }
  const all=skill?e.skills||[]:commands[family(a.app)];
  const items=all.filter(name=>name.toLowerCase().includes(q.filter));
  if(!items.length && !e.fetching) return;
  return {...q,items,selected:Math.min(e.choice||0,Math.max(0,items.length-1))};
}

function insert(e,q,i,cx) {
  if(!q.items[i] || e.input.value()!==q.value) return;
  const suffix=q.value.slice(q.end);
  const head=q.value.slice(0,q.start)+q.kind+q.items[i]+(q.kind==="$" && !/^\s/.test(suffix)?" ":"");
  e.input.set_value(head+suffix);
  e.input.set_selected_range?.({start:head.length,end:head.length});
  e.dismissed=e.input.value();
  e.input.focus();
  cx.notify();
}

export function hintKey(e,q,key,cx) {
  if(!q) return;
  if(key==="escape") e.dismissed=q.value;
  else if(key==="tab") insert(e,q,q.selected,cx);
  else if(q.items.length) e.choice=(q.selected+(key==="up"?-1:1)+q.items.length)%q.items.length;
  cx.notify();
}

export function hintBox(e,q,t) {
  const start=Math.max(0,q.selected-4);
  return v_flex().flex_none().gap(2).pb(6).border_b(1).border_color(t.border).text_size(13)
    .when(!q.items.length,x=>x.child(div().px(8).text_color(t.muted).child("读取技能…")))
    .children(q.items.slice(start,start+5).map((name,i)=>{
      const selected=i+start===q.selected;
      return h_flex().id("hint-"+i).h(29).rounded(7).px(9).gap(9).items_center().cursor_pointer()
        .when(selected,x=>x.bg(t.selected).text_color(t.accent))
        .hover(x=>x.bg(t.hover)).on_click((_,cx)=>insert(e,q,start+i,cx))
        .child(div().font_medium().truncate().child(q.kind+name))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted)
          .child(q.kind==="/"?labels[name]:""))
        .when(selected,x=>x.child(div().text_size(12).text_color(t.muted).child((i+start+1)+" / "+q.items.length)));
    }));
}

// Only explicit menu actions can navigate a CLI picker. Never send keys into
// an unrecognized, changed or blocked terminal, even when a draft is retained.
export function menuControls(a,cx,read,live,protect,send) {
  const e=a.editor,token=a.data.token,app=family(a.app),picker=a.data.meta?.picker;
  const suggestions=hints(a,read,cx);
  function press(keys,cx,command) {
    if(e.busy || e.pasting || !live()) return;
    if(keys[0]==="esc") e.pendingSwitch=null;
    if(!["idle","done"].includes(live().status)) {
      if(command && (command==="model" || command==="effort")) {
        const from=a.data.meta?.[command]||"当前值";
        e.pendingSwitch={kind:command,from,to:null,queued:true};
        e.notice=null;
        protect();
        cx.notify();
      }
      return;
    }
    const opening=command==="model" || command==="effort";
    e.busy=e.configuring=true;
    e.notice=null;
    protect();
    cx.notify();
    cx.spawn(async cx=>{
      try {
        const check=await read(a,token,picker?"picker":48);
        if(!live() || a.data?.token!==token) return;
        if(!["idle","done"].includes(check.state) || !["idle","done"].includes(live().status) ||
          (picker?JSON.stringify(check.picker)!==JSON.stringify(picker):!check.ready)) {
          e.notice=check.reason||"菜单已变化，请重新选择";
          return;
        }
        const result=await hc(["keys",a.id,...keys]);
        if(result.code!==0) throw Error();
        if(command && e.input.value()==="/"+command) e.input.set_value("");
        if(!live()) return;
        if(command && (!opening || app==="agy")) {
          chooseChat(a,false);
          return;
        }
        // Native dialogs render asynchronously. Wait for the screen to change,
        // without predicting a model or silently committing a second selection.
        for(const ms of [130,260,460,760,1000]) {
          await cx.sleep(ms);
          if(!live()) return;
          const result=await read(a,token,"picker");
          if(opening?result.picker:JSON.stringify(result.picker)!==JSON.stringify(picker)) return;
        }
        if(opening) e.notice="请在 TUI 查看模型菜单";
      } catch {e.notice="请在 TUI 核对命令状态";}
      finally {
        e.busy=e.configuring=false;
        a.at=0;
        a.stamp=null;
        protect();
        cx.notify();
      }
    });
  }
  function command(name,cx) {
    if(picker || !commands[app].includes(name)) return;
    const actual=name==="effort" && app!=="agy"?"model":name;
    if(!["idle","done"].includes(live()?.status)) {
      if(name==="model" || name==="effort") {
        e.pendingSwitch={kind:name,from:a.data.meta?.[name]||"当前值",to:null,queued:true};
        e.notice=null;
        protect();
        cx.notify();
      }
      return;
    }
    press(["/",...actual,"enter"],cx,name);
  }
  function select(keys,info,cx) {
    const from=a.data.meta?.[info.kind]||"当前值";
    e.pendingSwitch={...(e.pendingSwitch||{}),kind:info.kind,from,to:info.to,queued:false};
    press(keys,cx);
  }
  function submit(cx) {
    if(picker || e.busy) return;
    const q=hints(a,read,cx);
    if(q && (q.kind==="$" || !q.items.includes(q.filter) || q.selected)) {
      insert(e,q,q.selected,cx);
      return;
    }
    const name=e.input.value().slice(1);
    if(!e.files.length && e.input.value().startsWith("/") && commands[app].includes(name))
      command(name,cx);
    else send(cx);
  }
  return {suggestions,command,press,select,submit};
}

function moves(delta,minus="up",plus="down") {
  return Array(Math.abs(delta)).fill(delta<0?minus:plus);
}

export function pickerBox(e,p,t,controls,back) {
  const both=p.kind==="both",choose=controls.press,select=controls.select||choose;
  const item=(id,name,selected,keys,info)=>h_flex().id(id).h(30).flex_none().gap(6).px(9).rounded(6)
    .items_center().cursor_pointer().hover(x=>x.bg(t.hover))
    .when(selected,x=>x.bg(t.selected).text_color(t.accent))
    .on_click((_,cx)=>select(keys,info,cx))
    .child(div().truncate().child(name))
    .when(selected,x=>x.child(icon("clean",13,t.accent)));
  return v_flex().mx(14).mb(10).p(10).gap(6).rounded(13).bg(t.surface).border_1().border_color(t.border)
    .flex_none().when(e.configuring,x=>x.opacity(.65))
    .child(h_flex().items_center().gap(4)
      .child(div().pl(6).flex_1().font_semibold().child(p.kind==="effort"?"思考强度":both?"模型与思考强度":"模型"))
      .when(e.configuring,x=>x.child(icon("wait",14,t.muted)))
      .child(back).child(action("picker-back","back","","返回",cx=>choose(["esc"],cx))))
    .child(v_flex().id("cli-models").max_h(218).overflow_y_scrollbar().gap(2)
      .when(p.up,x=>x.child(action("models-up","showLess","","上一项",cx=>choose(moves(-p.selected-1),cx))))
      .children(p.labels.map((name,i)=>item("pick-model-"+i,name,i===p.selected,
        [...moves(i-p.selected),...(both?[]:["enter"])],{kind:"model",to:name})))
      .when(p.down,x=>x.child(action("models-down","showMore","","下一项",cx=>choose(moves(p.labels.length-p.selected),cx)))))
    .when(both,x=>x.child(h_flex().items_center().gap(4)
      .child(h_flex().id("effort-options").flex_1().min_w(0).h(32).gap(2).overflow_x_scroll()
        .children(p.levels.map((level,i)=>item("pick-effort-"+i,level,i===p.current,
          moves(i-p.current,"left","right"),{kind:"effort",to:level}))))
      .child(action("picker-apply","clean","应用","应用模型与思考强度",cx=>choose(["enter"],cx),true))));
}
