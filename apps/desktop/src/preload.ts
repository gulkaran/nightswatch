import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("connect", (address: string) =>
  ipcRenderer.invoke("connect", address),
);
