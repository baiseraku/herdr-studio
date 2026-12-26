import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { checking, closeOverlay, notify, openOverlay, run, setShared, theme, writeTextFile } from "herdr";
import { titleCall, titleRevision, titlesEnabled } from "./titles.js";
import { saveOption } from "./focus.js";
import { action, icon } from "./ui.js";

const protocols={auto:"自动识别",chat:"Chat Completions",responses:"Responses"};

export function settingsMenu(overlay) {
  const t=theme();
  function item(key,glyph,label,detail,open) {
    return h_flex().id(key).h(36).items_center().gap(9).px(9).rounded(7)
      .cursor_pointer().hover(x=>x.bg(t.hover))
      .on_click(()=>{closeOverlay(overlay);open();})
      .child(icon(glyph,15,t.muted)).child(div().flex_1().child(label))
      .child(div().text_size(12).text_color(t.muted).child(detail))
      .child(icon("expand",13,t.muted));
  }
  return v_flex().w_full().p(6).text_size(13).text_color(t.foreground)
    .child(item("herdr-settings","settings","Herdr 设置","",()=>run("app.settings")))
    .child(item("title-settings","edit","自动标题",titlesEnabled()?"开启":"关闭",()=>
      openOverlay({mod:"studio",kind:"dialog",frame:"none",modal:true,width:476,
        props:{part:"title-settings"}})));
}

function initFields(view,data) {
  view.form=data;
  view.protocol=data.protocol||"auto";
  view.editVersion=0;
  const fields=view.titleFields={
    endpoint:InputState.new({value:data.endpoint,placeholder:"输入完整请求地址（含路径）"}),
    model:InputState.new({value:data.model,placeholder:"输入模型名称"}),
    apiKey:InputState.new({placeholder:data.hasKey?"已保存 · 留空保留原密钥":"免鉴权服务可留空"}),
    rounds:InputState.new({value:String(data.rounds)}),
    maxChars:InputState.new({value:String(data.maxChars)})
  };
  fields.apiKey.set_masked(true);
  for(const input of Object.values(fields)) input.on("change",(_,cx)=>{
    if(view.closed) return;
    if(view.clearKey && fields.apiKey.value()) view.clearKey=false;
    edited(view);
    cx.notify();
  });
}

function edited(view) {
  view.editVersion++;
  view.testResult=view.formError=null;
}

export function initTitleSettings(view,options,cx) {
  view.overlay=options.overlay;
  view.enabled=view.initialEnabled=titlesEnabled();
  if(checking()) return;
  cx.spawn(async cx=>{
    const data=await titleCall("form");
    if(view.closed) return;
    if(data.state==="form") initFields(view,data);
    else view.formError="无法读取标题配置，请检查 titles.json 内容及文件权限。";
    cx.notify();
  });
}

function changes(view,testing=false) {
  const data=view.form;
  const values={};
  for(const [name,input] of Object.entries(view.titleFields)) values[name]=input.value().trim();
  const {endpoint,model,apiKey,rounds,maxChars}=values;
  if(!testing && view.protocol===(data.protocol||"auto") && !apiKey && !view.clearKey &&
      endpoint===data.endpoint && model===data.model &&
      rounds===String(data.rounds) && maxChars===String(data.maxChars)) {
    if(view.enabled && !endpoint) throw Error("请填写 API 地址和模型名称");
    return null;
  }
  if(!endpoint || !model) throw Error("请填写 API 地址和模型名称");
  if(!/^[1-8]$/.test(rounds)) throw Error("最近轮数应为 1 到 8 的整数");
  if(!/^[1-9]\d?$/.test(maxChars) || Number(maxChars)>48) throw Error("标题长度应为 1 到 48 的整数");
  if(data.hasKey && endpoint!==data.endpoint && !apiKey && !view.clearKey)
    throw Error("地址已更改，请输入新密钥或选择清除旧密钥");
  return {version:data.version,protocol:view.protocol,endpoint,model,apiKey,clearKey:!!view.clearKey,
    rounds:Number(rounds),maxChars:Number(maxChars)};
}

async function switchTitles(view,cx,enabled) {
  const ok=await saveOption(view,"auto_titles",()=>enabled).catch(()=>false);
  if(!ok) throw Error("开关更新失败，请重新打开设置");
  // Herdr applies settings.json asynchronously. Wait for the live layout
  // before making a replacement endpoint available to the queue.
  for(let i=0;i<30 && !view.closed && titlesEnabled()!==enabled;i++) await cx.sleep(50);
  if(view.closed || titlesEnabled()!==enabled) throw Error("尚未确认开关状态，请重新打开设置");
  view.initialEnabled=enabled;
}

async function submitForm(view,data,command) {
  // Transfer credentials via the private file only. Python consumes it
  // before validation and before any network call.
  const {path,token}=view.form;
  try {await writeTextFile(path,JSON.stringify(data),null);}
  catch {throw Error("无法写入配置，请重新打开设置后重试");}
  const result=await titleCall(command,token);
  if(result.state==="conflict") throw Error("配置已被修改，请重新打开设置");
  if(result.state==="key") throw Error("请为新地址输入密钥或清除旧密钥");
  if(result.state==="invalid") throw Error("请检查完整的 HTTPS 地址和密钥。仅本机允许 HTTP");
  return result;
}

function testMessage(result) {
  if(result.state==="http") {
    const hints={401:"请检查密钥",403:"请检查访问权限",404:"请检查地址和模型",429:"请检查额度或稍后重试"};
    return "HTTP "+result.status+" · "+(hints[result.status]||"请检查协议、地址和模型");
  }
  if(result.state==="timeout") return "请求超时，请稍后重试";
  if(result.state==="network") return "无法连接，请检查网络、证书和地址";
  if(result.state==="format") return "未收到有效标题，请检查协议和模型是否支持非流式输出";
  return "测试失败，请检查配置或重新打开设置";
}

function testTitles(view,cx) {
  if(checking() || view.saving || view.testing || view.closed) return;
  view.testResult=view.formError=null;
  let data;
  try {data=changes(view,true);}
  catch(e) {view.formError=e.message;return;}
  const revision=view.editVersion;
  view.testing=true;
  cx.spawn(async cx=>{
    try {
      const result=await submitForm(view,data,"test");
      if(view.closed || view.editVersion!==revision) return;
      if(result.state!=="tested") throw Error(testMessage(result));
      view.testResult="测试成功 · "+protocols[result.protocol]+" · "+result.title;
    } catch(e) {
      if(!view.closed && view.editVersion===revision) view.formError=e.message;
    } finally {
      view.testing=false;
      if(!view.closed) cx.notify();
    }
  });
}

function saveTitles(view,cx) {
  if(checking() || view.saving || view.testing || view.closed) return;
  view.testResult=view.formError=null;
  let data;
  try { data=changes(view); }
  catch(e) {view.formError=e.message;return;}
  view.saving=true;
  cx.spawn(async cx=>{
    try {
      if(view.initialEnabled!==titlesEnabled()) throw Error("自动标题开关已变化，请重新打开设置");
      if(view.initialEnabled && !view.enabled) await switchTitles(view,cx,false);
      let stamp;
      if(data) {
        const result=await submitForm(view,data,"save");
        if(result.state!=="saved") throw Error("保存失败，请检查配置目录权限");
        stamp=result.version;
        const {endpoint,model,rounds,maxChars,protocol}=data;
        const hasKey=!!data.apiKey || (!data.clearKey && view.form.hasKey);
        Object.assign(view.form,{endpoint,model,rounds,maxChars,protocol,hasKey,version:stamp});
        view.clearKey=false;
        if(view.closed) return;
        view.titleFields.apiKey.set_value("");
      } else if(view.enabled) {
        const result=await titleCall("verify",view.form.version);
        if(result.state!=="verified") throw Error("配置已被修改或不可用，请重新打开设置");
        stamp=result.version;
      }
      if(view.closed) return;
      if(stamp) setShared(titleRevision,stamp);
      if(view.enabled && !view.initialEnabled) {
        try {await switchTitles(view,cx,true);}
        catch(e) {throw Error((data?"API 已保存，":"")+e.message);}
      }
      if(!view.closed) {
        notify({title:view.enabled?"已保存并开启自动标题":"已保存设置，自动标题已关闭"});
        closeOverlay(view.overlay);
      }
    } catch(e) {
      if(!view.closed) {view.formError=e.message;view.saving=false;cx.notify();}
    }
  });
}

function note(t,text,color=t.muted) {
  return div().min_w(0).text_size(12).text_color(color).truncate().tooltip(text).child(text);
}

function field(t,input) {
  return h_flex().h(34).min_w(0).flex_1().items_center().px(9).rounded(7)
    .border_1().border_color(t.border).bg(t.input)
    .child(Input.new(input).flex_1().min_w(0).h_full());
}

function numberField(t,input,label,range) {
  return h_flex().flex_1().min_w(0).items_center().gap(8)
    .child(label).child(field(t,input)).child(note(t,range));
}

export function titleSettings(view) {
  const t=theme(),fields=view.titleFields;
  const busy=view.saving || view.testing;
  const cancel=()=>{if(!busy) closeOverlay(view.overlay);};
  const box=v_flex().w_full().p(20).gap(14).text_size(13).text_color(t.foreground);
  box.child(h_flex().items_center().gap(8)
    .child(div().flex_1().font_semibold().text_size(16).child("自动标题"))
    .child(action("titles-close","close","","关闭",cancel).opacity(busy?0.45:1)));
  if(!fields) return box.child(note(t,view.formError||"正在读取配置…"));
  const enabled=view.enabled;
  box.child(h_flex().items_center().gap(8)
    .child(div().flex_1().font_medium().child("根据最近对话更新侧栏标题"))
    .child(note(t,enabled?"开启":"关闭"))
    .child(h_flex().id("titles-toggle").w(34).h(20).p(3).rounded_full().items_center()
      .cursor_pointer().accessibility_label(enabled?"关闭自动标题":"开启自动标题")
      .bg(enabled?t.solid:t.input).when(enabled,x=>x.justify_end())
      .on_click((_,cx)=>{if(!view.saving) {view.enabled=!enabled;cx.notify();}})
      .child(div().size(14).rounded_full().bg(enabled?t.solid_foreground:t.muted))))
    .child(v_flex().gap(4).child(note(t,"生成时会将受管 Codex 或 MiniMax Code 对话摘录发送到以下 API。"))
      .child(note(t,"自动更新跳过 Herdr 助手。关闭自动更新后仍可右键「生成标题」。")))
    .child(div().h(1).bg(t.border));
  const selector=h_flex().items_center().gap(8).child(div().w(66).child("API 协议"));
  for(const [key,label] of Object.entries(protocols)) {
    selector.child(action("titles-"+key,"",label,key==="auto"?"按完整地址的路径识别协议":label,()=>{
      if(view.saving || view.protocol===key) return;
      view.protocol=key;
      edited(view);
    },view.protocol===key,t));
  }
  box.child(selector);
  for(const [key,label] of [["endpoint","API 地址"],["model","模型"],["apiKey","API Key"]]) {
    box.child(h_flex().gap(8).items_center()
      .child(div().w(66).child(label)).child(field(t,fields[key]))
      .when(key==="apiKey" && view.form.hasKey,x=>x.child(action("clear-title-key","",
        view.clearKey?"撤销清除":"清除","保存后移除已有密钥",()=>{
          if(view.saving) return;
          fields.apiKey.set_value("");
          view.clearKey=!view.clearKey;
          edited(view);
        },view.clearKey,t))));
  }
  const hint=view.protocol==="auto"?"路径以 /responses 结尾时使用 Responses，其余使用 Chat Completions。":
    "填写完整请求地址，例如 "+(view.protocol==="responses"?"https://api.example.com/v1/responses":"https://api.example.com/v1/chat/completions");
  return box.child(note(t,hint))
    .child(h_flex().gap(22).items_center()
      .child(numberField(t,fields.rounds,"最近轮数","1–8 轮"))
      .child(numberField(t,fields.maxChars,"标题长度","1–48 字符")))
    .child(div().h(1).bg(t.border))
    .when(!!view.formError,x=>x.child(note(t,view.formError,t.blocked)))
    .when(!!view.testResult,x=>x.child(note(t,view.testResult,t.accent)))
    .child(h_flex().justify_end().gap(8).items_center()
      .child(action("titles-test","",view.testing?"测试中…":"测试连接",
        "用模拟对话请求一次标题，可能产生 API 费用。不会保存设置。",cx=>testTitles(view,cx))
        .opacity(view.saving?0.45:1))
      .child(div().flex_1())
      .child(action("titles-cancel","","取消","放弃更改",cancel).opacity(busy?0.45:1))
      .child(action("titles-save","",view.saving?"保存中…":"保存","保存自动标题设置",
        cx=>saveTitles(view,cx),true,t).bg(t.solid).text_color(t.solid_foreground)
        .opacity(view.testing?0.45:1).hover(x=>x.bg(t.solid).text_color(t.solid_foreground))));
}
