import { requireNativeView } from "expo";
import type { ViewProps } from "react-native";

export interface NightswatchBrowserNavigationEvent {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

export interface NightswatchBrowserLoadErrorEvent {
  message: string;
}

export interface NightswatchBrowserViewProps extends ViewProps {
  url: string;
  driverScript: string;
  onNavigationChange?: (event: { nativeEvent: NightswatchBrowserNavigationEvent }) => void;
  onLoadError?: (event: { nativeEvent: NightswatchBrowserLoadErrorEvent }) => void;
}

export interface NightswatchBrowserRef {
  loadUrl(url: string): Promise<void>;
  goBack(): Promise<void>;
  goForward(): Promise<void>;
  reload(): Promise<void>;
  runInFrames(
    functionBody: string,
    argsJson: string,
    includeCrossOrigin: boolean,
  ): Promise<string[]>;
}

let cachedNativeView: React.ComponentType<
  NightswatchBrowserViewProps & { ref?: React.Ref<NightswatchBrowserRef> }
> | null = null;

try {
  cachedNativeView = requireNativeView<NightswatchBrowserViewProps>("NightswatchBrowser");
} catch {
  cachedNativeView = null;
}

export const isNativeBrowserAvailable = cachedNativeView !== null;

export const NightswatchBrowserNativeView = cachedNativeView;
