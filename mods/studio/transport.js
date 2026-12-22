import { appHome, exec } from "herdr";

export async function request(op,s,path="",directory="") {
  const args=["-I","-B",appHome()+"/mods/studio/mirror.py",op,s.localRoot,path,s.mirror?.id||"",s.mirror?.binding||"",directory];
  const budgets={detect:8000,stage:8000,save:480000,get:360000,refresh:360000,follow:360000};
  const result=await exec("/usr/bin/python3",args,{timeout:budgets[op]||90000});
  if(result.code!==0) throw Error("无法调用 Ferret 远程预览");
  const data=JSON.parse(result.stdout);
  if(data.error) throw Error(data.error);
  return data;
}
