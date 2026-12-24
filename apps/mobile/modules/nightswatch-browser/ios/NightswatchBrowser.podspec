Pod::Spec.new do |s|
  s.name             = 'NightswatchBrowser'
  s.version          = '0.1.0'
  s.summary          = 'In-app WKWebView browser with cross-frame Form Driver injection for Nightswatch iOS.'
  s.description      = 'Provides a native WKWebView ExpoView supporting cross-frame WKUserScript injection and frame-aware async JavaScript execution.'
  s.homepage         = 'https://github.com/gulkaran/nightswatch'
  s.license          = 'UNLICENSED'
  s.author           = 'Nightswatch'
  s.platforms        = { :ios => '16.4' }
  s.swift_version    = '5.9'
  s.source           = { :git => 'https://github.com/gulkaran/nightswatch.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks       = 'WebKit'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
  s.source_files     = '**/*.{h,m,swift}'
end
