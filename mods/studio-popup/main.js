import NativeMenu from "./native.js";
import { popupFrame } from "./popup.js";

// The installer supplies the matching Herdr menu locally. Preserve the
// installed menu's commands, keyboard navigation and confirmation behavior.
export default class StudioMenu extends NativeMenu {
  render(cx) {
    return popupFrame(super.render(cx));
  }
}
