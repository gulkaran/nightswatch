import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("connect", (address: unknown) =>
  ipcRenderer.invoke("connect", address),
);
