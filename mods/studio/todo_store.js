import { notify } from "herdr";

export const todoStore="studio.todos.v1";
export const dayMs=24*60*60*1000;
export const historyTTL=7*dayMs;
export const todoWarn=title=>notify({title,level:"warning"});

export function isExpiredHistory(card,now=Date.now()) {
  return !!(card?.sent && typeof card.sent==="number" && now-card.sent>=historyTTL);
}

export function pruneExpired(cards,now=Date.now()) {
  return cards.filter(c=>!isExpiredHistory(c,now));
}

export function historySubtitle(card,now=Date.now()) {
  const remain=Math.max(0,historyTTL-(now-card.sent));
  const label=remain<dayMs?"不足1天":"剩"+Math.ceil(remain/dayMs)+"天";
  return (card.deleted?"已删除":"已填入")+" · "+label;
}

export function parseStore(raw) {
  const cards=JSON.parse(raw??"[]");
  if(!Array.isArray(cards) || cards.some(c=>!c || typeof c.id!=="string" || typeof c.text!=="string"))
    return null;
  return cards;
}

export function readStoredTodos() {
  try {
    const raw=localStorage.getItem(todoStore);
    if(raw==null) return {ok:true,items:[],raw:null};
    const items=parseStore(raw);
    return items?{ok:true,items,raw}:{ok:false,items:null};
  } catch {
    return {ok:false,items:null};
  }
}

export function saveTodos(view,next,now=Date.now()) {
  const stored=readStoredTodos();
  if(!stored.ok) {
    todoWarn("保存失败，请检查本地存储");
    return false;
  }
  const base=stored.raw===view.todoRaw?(view.todos||[]):stored.items;
  const result=typeof next==="function"?next(base):next;
  if(result===null) {
    view.todos=pruneExpired(base,now);
    view.todoRaw=stored.raw;
    return false;
  }
  const cleaned=pruneExpired(result,now);
  try {
    const serialized=JSON.stringify(cleaned);
    if(serialized!==stored.raw) localStorage.setItem(todoStore,serialized);
    view.todos=cleaned;
    view.todoRaw=serialized;
    view.todoPruneAt=now;
    return true;
  } catch {
    todoWarn("保存失败，请检查本地存储");
    return false;
  }
}

export function matchesSnapshot(cur,snap) {
  return !!cur && !!cur.sent===!!snap.sent && cur.text===snap.text;
}

export function mergeEditTodo(base,card,text,baseSnap) {
  const next={id:card.id,text};
  if(!baseSnap) return {cards:[next,...base.filter(c=>c.id!==next.id)],stale:false};
  const cur=base.find(c=>c.id===card.id);
  if(!matchesSnapshot(cur,baseSnap)) return {cards:null,stale:true};
  return {cards:base.map(c=>c.id===card.id?next:c),stale:false};
}

export function mergeRemoveTodo(base,card,archived) {
  const cur=base.find(c=>c.id===card.id);
  if(!matchesSnapshot(cur,{sent:!!card.sent,text:card.text})) return {cards:null,stale:true};
  const next=base.filter(c=>c.id!==card.id);
  if(archived) next.unshift(archived);
  return {cards:next,stale:false};
}

export function mergeRestoreTodo(base,card,now=Date.now()) {
  const cur=base.find(c=>c.id===card.id);
  if(!cur || !cur.sent || isExpiredHistory(cur,now) || cur.text!==card.text)
    return {cards:null,stale:true};
  return {cards:[{id:card.id,text:cur.text},...base.filter(c=>c.id!==card.id)],stale:false};
}
