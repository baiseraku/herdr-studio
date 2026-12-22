import { theme } from "herdr";

// Frame the actual painted root. An opaque child of Herdr's default frame
// can paint straight through its rounded corners.
export function popupFrame(root) {
  return root.rounded(14).bg(theme().popover).border_1().border_color(theme().border)
    .shadow_lg().overflow_hidden();
}
