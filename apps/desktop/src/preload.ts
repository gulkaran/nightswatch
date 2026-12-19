import { type NightswatchDesktop, UpdateStateSchema } from "@nightswatch/shared";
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
    async getUpdateState() {
      return UpdateStateSchema.parse(await ipcRenderer.invoke("get-update-state"));
    },
    onUpdateState(callback) {
      const listener = (_event: Electron.IpcRendererEvent, input: unknown) =>
        callback(UpdateStateSchema.parse(input));
      ipcRenderer.on("update-state", listener);
      return () => {
        ipcRenderer.off("update-state", listener);
      };
    },
    installUpdate() {
      return ipcRenderer.invoke("install-update");
    },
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
    ...(process.argv.includes("--nightswatch-local")
      ? {
          revealFile(path: string) {
            ipcRenderer.send("reveal-file", path);
          },
        }
      : {}),
  } satisfies NightswatchDesktop);
}
