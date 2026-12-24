import ExpoModulesCore

public final class NightswatchBrowserModule: Module {
  public func definition() -> ModuleDefinition {
    Name("NightswatchBrowser")

    View(NightswatchBrowserView.self) {
      Events("onNavigationChange", "onLoadError")

      Prop("driverScript") { (view: NightswatchBrowserView, script: String) in
        view.setDriverScript(script)
      }

      Prop("url") { (view: NightswatchBrowserView, url: String) in
        view.setInitialUrl(url)
      }

      AsyncFunction("loadUrl") { (view: NightswatchBrowserView, url: String) in
        view.loadUrl(url)
      }

      AsyncFunction("goBack") { (view: NightswatchBrowserView) in
        view.goBack()
      }

      AsyncFunction("goForward") { (view: NightswatchBrowserView) in
        view.goForward()
      }

      AsyncFunction("reload") { (view: NightswatchBrowserView) in
        view.reload()
      }

      AsyncFunction("runInFrames") {
        (view: NightswatchBrowserView, functionBody: String, argsJson: String, includeCrossOrigin: Bool, promise: Promise) in
        view.runInFrames(
          functionBody: functionBody,
          argsJson: argsJson,
          includeCrossOrigin: includeCrossOrigin
        ) { results in
          promise.resolve(results)
        }
      }
    }
  }
}
