import type { NightswatchDesktop } from "@nightswatch/shared";
import { contextBridge, ipcRenderer } from "electron";

if (process.isMainFrame && location.protocol === "file:") {
  contextBridge.exposeInMainWorld("connect", (address: unknown) =>
    ipcRenderer.invoke("connect", address),
  );
} else if (
  process.isMainFrame &&
  (location.protocol === "http:" || location.protocol === "https:") &&
  process.argv.includes(`--nightswatch-origin=${location.origin}`)
) {
  contextBridge.exposeInMainWorld("nightswatchDesktop", {
    setAttention(snapshot) {
      ipcRenderer.send("attention", snapshot);
    },
    onOpenApplication(callback) {
      const listener = (_event: Electron.IpcRendererEvent, id: string) => callback(id);
      ipcRenderer.on("open-application", listener);
      return () => {
        ipcRenderer.off("open-application", listener);
      };
    },
  } satisfies NightswatchDesktop);
}
