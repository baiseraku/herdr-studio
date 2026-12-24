// Keep outer controls legible on the translucent canvas in each appearance.
export function frameTheme(t,pref) {
  const name=pref.dark?pref.theme_dark:pref.theme_light;
  if(name==="nordic-winter-light") return {...t,nordic:true,
    border:"#335b5e35",hover:"#c9dfe7",selected:"#adcbd5",muted:"#38535e"};
  if(name!=="nordic-winter") return t;
  return {...t,nordic:true,foreground:"#eff4f6",muted:"#c1d5dd",dim:"#9cb8c6",
    surface:"#172a31",border:"#9cb8c650",hover:"#39525b",selected:"#335b5e",
    accent:"#b8dce6",working:"#b4dafa",blocked:"#f6d59f",done:"#9ae0c1",
    idle:"#9cb8c6",ansi1:"#ffafa6"};
}
