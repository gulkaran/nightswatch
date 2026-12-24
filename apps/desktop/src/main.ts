import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  AttentionSnapshotSchema,
  BrowserBoundsSchema,
  OpenDesktopBrowserRequestSchema,
  type UpdateState,
} from "@nightswatch/shared";
import {
  BrowserWindow,
  Menu,
  Notification,
  app,
  ipcMain,
  autoUpdater as nativeUpdater,
  shell,
} from "electron";
import { autoUpdater } from "electron-updater";
import { createAttention } from "./attention";
import { DesktopBrowserBridgeClient } from "./browser-bridge";
import { DesktopBrowserManager } from "./browser-manager";
import { type Connection, connection, readConnection, saveConnection, webUrl } from "./connection";
import { type RunningServer, startLocalServer } from "./local-server";
import { createGithubUpdates, createUpdates, updateMode } from "./updates";
import { focusWindow, navigation, partition } from "./window";

const setup = pathToFileURL(join(__dirname, "connect.html")).href;
const file = join(app.getPath("userData"), "connection.json");
let quitting = false;
// Centers the traffic lights in the web app's 52px sidebar header.
const TRAFFIC_LIGHTS = { x: 18, y: 19 };
let current: BrowserWindow | undefined;

function publishUpdate(state: UpdateState) {
  const contents = current?.webContents;
  if (!contents || !webUrl(contents.getURL())) return;
  contents.send("update-state", state);
  if (state.kind === "error" && !owned && !stopping && readConnection(file)?.mode === "local") {
    void openConnection({ mode: "local" });
  }
}

const mode = updateMode(app.isPackaged, process.execPath);
const updates =
  mode === "github"
    ? createGithubUpdates(app.getVersion(), publishUpdate, shell.openExternal)
    : createUpdates(mode === "signed" ? autoUpdater : undefined, publishUpdate, stopLocal);

function show(origin: string | null, error = false) {
  const win = new BrowserWindow({
    width: origin ? 1280 : 520,
    height: origin ? 840 : 480,
    minWidth: 440,
    minHeight: 360,
    title: "Nightswatch",
    ...(origin && process.platform === "darwin"
      ? { titleBarStyle: "hidden" as const, trafficLightPosition: TRAFFIC_LIGHTS }
      : {}),
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(__dirname, "preload.js"),
      ...(origin
        ? { partition: partition(origin), additionalArguments: [`--nightswatch-origin=${origin}`] }
        : {}),
    },
  });
  const old = current;
  current = win;
  old?.destroy();
  const contents = win.webContents;
  if (origin) {
    const attention = createAttention(
      (label) => app.dock?.setBadge(label),
      ({ id, title, company }) => {
        if (!Notification.isSupported()) return;
        const notification = new Notification({
          title: "Nightswatch",
          body: `Application to ${title} at ${company} is ready to submit`,
        });
        notification.once("click", () => {
          if (current !== win || navigation(origin, contents.getURL()) !== "allow") return;
          focusWindow(win);
          contents.send("open-application", id);
        });
        notification.show();
      },
    );
    function authorized(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) {
      const frame = event.senderFrame;
      return (
        current === win &&
        frame &&
        frame === contents.mainFrame &&
        navigation(origin, frame.url) === "allow"
      );
    }
    contents.ipc.handle("get-update-state", (event) =>
      authorized(event) ? updates.state() : { kind: "disabled" },
    );
    contents.ipc.handle("install-update", (event) => {
      if (authorized(event)) return updates.install();
    });
    contents.ipc.on("attention", (event, input: unknown) => {
      if (!authorized(event)) return;
      const snapshot = AttentionSnapshotSchema.safeParse(input);
      if (snapshot.success) attention.update(snapshot.data);
    });
    const browserManager = new DesktopBrowserManager(win, origin, (state) => {
      if (current === win && !contents.isDestroyed()) {
        contents.send("browser-state", state);
      }
    });
    const browserBridge = new DesktopBrowserBridgeClient(
      origin,
      (url, init) => contents.session.fetch(url, init),
      browserManager,
      (blocker) => {
        if (current !== win || contents.isDestroyed()) return;
        const label =
          blocker.kind === "captcha"
            ? "CAPTCHA needed"
            : blocker.kind === "login_wall"
              ? "Sign-in needed"
              : "Verification code needed";
        if (Notification.isSupported()) {
          const notification = new Notification({
            title: `${label} · ${blocker.company}`,
            body: `${blocker.title} — ${blocker.detail}`,
          });
          notification.once("click", () => {
            if (current !== win || navigation(origin, contents.getURL()) !== "allow") return;
            focusWindow(win);
            contents.send("browser-dock-request", blocker.applicationId);
          });
          notification.show();
        }
      },
    );
    browserBridge.start();
    contents.ipc.handle("browser-open", (event, input: unknown) => {
      if (!authorized(event)) throw new Error("Unauthorized");
      const parsed = OpenDesktopBrowserRequestSchema.parse(input);
      return browserManager.open(parsed);
    });
    contents.ipc.on("browser-set-bounds", (event, applicationId: unknown, bounds: unknown) => {
      if (!authorized(event) || typeof applicationId !== "string") return;
      const parsed = BrowserBoundsSchema.safeParse(bounds);
      if (parsed.success) browserManager.setBounds(applicationId, parsed.data);
    });
    contents.ipc.on("browser-set-visible", (event, applicationId: unknown, visible: unknown) => {
      if (!authorized(event) || typeof applicationId !== "string" || typeof visible !== "boolean")
        return;
      browserManager.setVisible(applicationId, visible);
    });
    contents.ipc.handle("browser-navigate", (event, applicationId: unknown, url: unknown) => {
      if (!authorized(event) || typeof applicationId !== "string" || typeof url !== "string")
        throw new Error("Unauthorized");
      return browserManager.navigate(applicationId, url);
    });
    contents.ipc.on("browser-go-back", (event, applicationId: unknown) => {
      if (authorized(event) && typeof applicationId === "string")
        browserManager.goBack(applicationId);
    });
    contents.ipc.on("browser-go-forward", (event, applicationId: unknown) => {
      if (authorized(event) && typeof applicationId === "string")
        browserManager.goForward(applicationId);
    });
    contents.ipc.on("browser-reload", (event, applicationId: unknown) => {
      if (authorized(event) && typeof applicationId === "string")
        browserManager.reload(applicationId);
    });
    contents.ipc.handle("browser-autofill", (event, applicationId: unknown) => {
      if (!authorized(event) || typeof applicationId !== "string") throw new Error("Unauthorized");
      return browserManager.autofill(applicationId);
    });
    contents.ipc.handle("browser-mark-submitted", (event, applicationId: unknown) => {
      if (!authorized(event) || typeof applicationId !== "string") throw new Error("Unauthorized");
      return browserManager.markSubmitted(applicationId);
    });
    contents.ipc.handle("browser-capture-snapshot", (event, applicationId: unknown) => {
      if (!authorized(event) || typeof applicationId !== "string") return null;
      return browserManager.captureSnapshot(applicationId);
    });
    contents.ipc.handle("browser-close", (event, applicationId: unknown) => {
      if (!authorized(event) || typeof applicationId !== "string") return;
      return browserManager.close(applicationId);
    });
    contents.ipc.handle("browser-get-state", (event, applicationId: unknown) => {
      if (!authorized(event) || typeof applicationId !== "string") return null;
      return browserManager.getState(applicationId);
    });
    win.once("closed", () => {
      attention.reset();
      browserBridge.stop();
      browserManager.destroyAll();
    });
  }
  win.on("close", (event) => {
    if (process.platform === "darwin" && !quitting) {
      event.preventDefault();
      win.hide();
    }
  });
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
    if (current === win && origin) void changeServer(true);
  });
}

let owned: { controller: AbortController; server: Promise<RunningServer> } | undefined;
let stopping: Promise<void> | undefined;

function stopLocal() {
  if (!owned) return stopping;
  const active = owned;
  owned = undefined;
  active.controller.abort();
  stopping = active.server
    .then(
      (server) => server.stop(),
      () => {},
    )
    .finally(() => {
      stopping = undefined;
    });
  return stopping;
}

async function changeServer(error = false) {
  await stopLocal();
  show(null, error);
}

async function openConnection(next: Connection) {
  if (next.mode === "remote") {
    show(next.origin);
    return;
  }
  const controller = new AbortController();
  const runtime = app.isPackaged
    ? join(process.resourcesPath, "runtime")
    : join(app.getAppPath(), "..");
  const webDist = app.isPackaged
    ? join(process.resourcesPath, "web/dist")
    : join(runtime, "web/dist");
  const server = startLocalServer({
    runtime,
    webDist,
    userData: app.getPath("userData"),
    node: app.isPackaged ? join(runtime, "node") : (process.env.npm_node_execpath ?? "node"),
    signal: controller.signal,
    onExit: () => {
      if (!controller.signal.aborted) void changeServer(true);
    },
  });
  owned = { controller, server };
  try {
    const { origin } = await server;
    if (!controller.signal.aborted) show(origin);
  } catch {
    if (!controller.signal.aborted) await changeServer(true);
  }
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
  if (owned || stopping) return "Starting local server…";
  const next = connection(input);
  if (!next)
    return "Enter an HTTP or HTTPS address without credentials, paths, or query parameters.";
  try {
    saveConnection(file, next);
  } catch {
    return "Could not save the server address.";
  }
  void openConnection(next);
  if (next.mode === "local") return "Starting local server…";
});

app.whenReady().then(() => {
  void updates.check();
  setInterval(() => void updates.check(), 6 * 60 * 60 * 1000).unref();
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name,
        submenu: [
          { role: "about" },
          { type: "separator" },
          { label: "Change Server", accelerator: "Cmd+,", click: () => void changeServer() },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      { role: "editMenu" },
      { role: "viewMenu" },
      {
        label: "History",
        submenu: [
          {
            label: "Back",
            accelerator: "Cmd+[",
            click: () => {
              if (current?.webContents.navigationHistory.canGoBack()) {
                current.webContents.navigationHistory.goBack();
              }
            },
          },
          {
            label: "Forward",
            accelerator: "Cmd+]",
            click: () => {
              if (current?.webContents.navigationHistory.canGoForward()) {
                current.webContents.navigationHistory.goForward();
              }
            },
          },
        ],
      },
      { role: "windowMenu" },
    ]),
  );
  const saved = readConnection(file);
  if (saved) void openConnection(saved);
  else show(null);
});
nativeUpdater.on("before-quit-for-update", () => {
  quitting = true;
});
app.on("activate", () => {
  if (current) focusWindow(current);
});
app.on("window-all-closed", () => app.quit());
app.on("before-quit", (event) => {
  quitting = true;
  const pending = stopLocal();
  if (!pending) return;
  event.preventDefault();
  void pending.then(() => app.quit());
});
