import * as formDriver from "./index.js";

declare global {
  var NightswatchFormDriver: typeof formDriver;
}

/** The injected bundle's one global, for the extension and the Submit Runner to call into. */
globalThis.NightswatchFormDriver = formDriver;
