import {
  BrowserViewStateSchema,
  type DesktopBrowserBridge,
  type NightswatchDesktop,
  UpdateStateSchema,
} from "@nightswatch/shared";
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
  const browser: DesktopBrowserBridge = {
    async open(input) {
      return BrowserViewStateSchema.parse(await ipcRenderer.invoke("browser-open", input));
    },
    setBounds(applicationId, bounds) {
      ipcRenderer.send("browser-set-bounds", applicationId, bounds);
    },
    setVisible(applicationId, visible) {
      ipcRenderer.send("browser-set-visible", applicationId, visible);
    },
    navigate(applicationId, url) {
      return ipcRenderer.invoke("browser-navigate", applicationId, url);
    },
    goBack(applicationId) {
      ipcRenderer.send("browser-go-back", applicationId);
    },
    goForward(applicationId) {
      ipcRenderer.send("browser-go-forward", applicationId);
    },
    reload(applicationId) {
      ipcRenderer.send("browser-reload", applicationId);
    },
    async autofill(applicationId) {
      return BrowserViewStateSchema.parse(
        await ipcRenderer.invoke("browser-autofill", applicationId),
      );
    },
    async markSubmitted(applicationId) {
      return BrowserViewStateSchema.parse(
        await ipcRenderer.invoke("browser-mark-submitted", applicationId),
      );
    },
    captureSnapshot(applicationId) {
      return ipcRenderer.invoke("browser-capture-snapshot", applicationId);
    },
    close(applicationId) {
      return ipcRenderer.invoke("browser-close", applicationId);
    },
    async getState(applicationId) {
      const state = await ipcRenderer.invoke("browser-get-state", applicationId);
      return state ? BrowserViewStateSchema.parse(state) : null;
    },
    onState(callback) {
      const listener = (_event: Electron.IpcRendererEvent, input: unknown) =>
        callback(BrowserViewStateSchema.parse(input));
      ipcRenderer.on("browser-state", listener);
      return () => {
        ipcRenderer.off("browser-state", listener);
      };
    },
    onDockRequest(callback) {
      const listener = (_event: Electron.IpcRendererEvent, id: string) => callback(id);
      ipcRenderer.on("browser-dock-request", listener);
      return () => {
        ipcRenderer.off("browser-dock-request", listener);
      };
    },
  };

  contextBridge.exposeInMainWorld("nightswatchDesktop", {
    titleBar: process.platform === "darwin" ? "inset" : "native",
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
    browser,
  } satisfies NightswatchDesktop);
}
