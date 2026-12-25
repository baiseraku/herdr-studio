import { div } from "gpui-kit";
import { h_flex } from "gpui-base";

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

export function sidebarColors(dark,t) {
  if(t?.nordic) return {
    line:t.border,current:dark?"#9cb8c618":"#ffffff65",selected:t.selected,
    ink:t.foreground,hover:t.hover,marker:t.accent,
  };
  return dark ? {
    line:"#a0b4d332", current:"#ffffff0e",
    selected:"#2d4870", ink:"#e3efff", hover:"#293448", marker:"#9fc5ff",
  } : {
    line:"#4058822b", current:"#ffffff73",
    selected:"#c9defb", ink:"#173f7a", hover:"#dce4ef", marker:"#285caa",
  };
}

// Workspace and todo groups share the same full-width hover and divider.
export const sidebarMetrics={leftInset:10,listInset:5,buttonInset:6,actionWidth:27,rowGap:4,groupGap:2};

export function sidebarDivider(colors) {
  return div().h(1).flex_none().mx(8).my(3).bg(colors.line);
}

export function sidebarGroupRow(id,colors,interactive=true) {
  const {buttonInset,rowGap}=sidebarMetrics;
  return h_flex().id(id).h(35).px(buttonInset).flex_none().items_center().rounded(7).gap(rowGap)
    .when(interactive,x=>x.cursor_pointer().hover(y=>y.bg(colors.hover)));
}
