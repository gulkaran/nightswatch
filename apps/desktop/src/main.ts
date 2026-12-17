import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { BrowserWindow, Menu, app, ipcMain, shell } from "electron";
import { connection, readConnection, saveConnection, webUrl } from "./connection";
import { navigation, partition } from "./window";

const setup = pathToFileURL(join(__dirname, "connect.html")).href;
const file = join(app.getPath("userData"), "connection.json");
let current: BrowserWindow | undefined;

function show(origin: string | null, error = false) {
  const win = new BrowserWindow({
    width: origin ? 1280 : 520,
    height: origin ? 840 : 400,
    minWidth: 440,
    minHeight: 360,
    title: "Nightswatch",
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      ...(origin ? { partition: partition(origin) } : { preload: join(__dirname, "preload.js") }),
    },
  });
  const old = current;
  current = win;
  old?.destroy();
  const contents = win.webContents;
  contents.session.setPermissionRequestHandler((_wc, _permission, respond) => respond(false));
  contents.session.setPermissionCheckHandler(() => false);
  contents.setWindowOpenHandler(({ url }) => {
    const target = webUrl(url);
    if (origin && target) void shell.openExternal(target.href);
    return { action: "deny" };
  });
  contents.on("will-frame-navigate", (event) => {
    const action = navigation(origin, event.url);
    if (action === "allow") return;
    event.preventDefault();
    if (action === "external" && event.isMainFrame && event.initiator === contents.mainFrame)
      void shell.openExternal(event.url);
  });
  contents.on("will-redirect", (event) => {
    if (navigation(origin, event.url) !== "allow") event.preventDefault();
  });
  win.on("closed", () => {
    if (current === win) current = undefined;
  });
  void win.loadURL(origin ?? (error ? `${setup}#error` : setup)).catch(() => {
    if (current === win && origin) show(null, true);
  });
}

ipcMain.handle("connect", (event, input: unknown) => {
  const frame = event.senderFrame;
  if (
    !frame ||
    event.sender !== current?.webContents ||
    frame !== event.sender.mainFrame ||
    frame.url.split("#")[0] !== setup
  )
    return "Unauthorized";
  const next = connection(input);
  if (!next)
    return "Enter an HTTP or HTTPS address without credentials, paths, or query parameters.";
  try {
    saveConnection(file, next);
  } catch {
    return "Could not save the server address.";
  }
  show(next.origin);
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name,
        submenu: [
          { role: "about" },
          { type: "separator" },
          { label: "Change Server", accelerator: "Cmd+,", click: () => show(null) },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      { role: "editMenu" },
      { role: "viewMenu" },
      { role: "windowMenu" },
    ]),
  );
  show(readConnection(file)?.origin ?? null);
});
app.on("window-all-closed", () => app.quit());
