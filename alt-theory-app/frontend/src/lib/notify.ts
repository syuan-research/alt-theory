/**
 * Desktop notifications for work finishing in a conversation you are not
 * looking at (v1.3.0-alpha.3).
 *
 * The Electron renderer is a Chromium window, so the Web Notification API
 * shows the toast; clicking it asks the native shell to restore and focus
 * the window (the renderer's window.focus() cannot bring a minimized or
 * background Electron window forward). In a plain browser it still falls
 * back to window.focus().
 *
 * Nothing fires while the window is focused: if the user is here, the
 * conversation itself is the notification.
 */
import { focusMainWindow } from "@/lib/native";

export function notifyBackground(title: string, body: string): void {
  if (typeof Notification === "undefined") return;
  if (document.hasFocus()) return;
  const show = () => {
    try {
      const notification = new Notification(title, { body, silent: false });
      notification.onclick = () => {
        if (!focusMainWindow()) window.focus();
        notification.close();
      };
    } catch {
      // Notifications unavailable (blocked, or a browser tab without permission).
    }
  };
  if (Notification.permission === "granted") show();
  else if (Notification.permission !== "denied") {
    void Notification.requestPermission().then((result) => {
      if (result === "granted") show();
    });
  }
}
