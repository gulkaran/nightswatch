import assert from "node:assert/strict";
import test from "node:test";
import { computeNativeFingerprint, selectSimulatorDevice } from "./ios-live.mjs";

const SIMCTL_FIXTURE = {
  devices: {
    "com.apple.CoreSimulator.SimRuntime.watchOS-12-0": [
      {
        udid: "WATCH-1",
        name: "Apple Watch Ultra",
        state: "Booted",
        isAvailable: true,
        deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.Apple-Watch-Ultra",
      },
    ],
    "com.apple.CoreSimulator.SimRuntime.iOS-18-5": [
      {
        udid: "IPHONE-16-OLD",
        name: "iPhone 16 Pro",
        state: "Shutdown",
        isAvailable: true,
        deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro",
      },
    ],
    "com.apple.CoreSimulator.SimRuntime.iOS-27-0": [
      {
        udid: "IPAD-NEW",
        name: "iPad Pro 13-inch",
        state: "Booted",
        isAvailable: true,
        deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch",
      },
      {
        udid: "IPHONE-UNAVAILABLE",
        name: "iPhone 18 Pro",
        state: "Shutdown",
        isAvailable: false,
        deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-18-Pro",
      },
      {
        udid: "IPHONE-18-PRO",
        name: "iPhone 18 Pro",
        state: "Shutdown",
        isAvailable: true,
        deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-18-Pro",
      },
      {
        udid: "IPHONE-18-MAX",
        name: "iPhone 18 Pro Max",
        state: "Shutdown",
        isAvailable: true,
        deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-18-Pro-Max",
      },
    ],
    "com.apple.CoreSimulator.SimRuntime.iOS-9-3": [
      {
        udid: "IPHONE-6S",
        name: "iPhone 6s",
        state: "Shutdown",
        isAvailable: true,
        deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-6s",
      },
    ],
  },
};

test("selectSimulatorDevice picks newest iOS runtime available iPhone when none are booted", () => {
  const device = selectSimulatorDevice(SIMCTL_FIXTURE);
  assert.equal(device.udid, "IPHONE-18-PRO");
  assert.equal(device.name, "iPhone 18 Pro");
  assert.equal(device.runtimeVersion, "27.0.0");
});

test("selectSimulatorDevice prefers an already-booted iPhone over newer shutdown iPhones", () => {
  const fixture = structuredClone(SIMCTL_FIXTURE);
  fixture.devices["com.apple.CoreSimulator.SimRuntime.iOS-18-5"][0].state = "Booted";

  const device = selectSimulatorDevice(fixture);
  assert.equal(device.udid, "IPHONE-16-OLD");
  assert.equal(device.state, "Booted");
});

test("selectSimulatorDevice breaks ties across multiple booted iPhones by newest numeric iOS runtime", () => {
  const fixture = structuredClone(SIMCTL_FIXTURE);
  fixture.devices["com.apple.CoreSimulator.SimRuntime.iOS-9-3"][0].state = "Booted";
  fixture.devices["com.apple.CoreSimulator.SimRuntime.iOS-18-5"][0].state = "Booted";

  const device = selectSimulatorDevice(fixture);
  assert.equal(device.udid, "IPHONE-16-OLD");
  assert.equal(device.runtimeVersion, "18.5.0");
});

test("selectSimulatorDevice honors explicit --udid even when another device is booted", () => {
  const fixture = structuredClone(SIMCTL_FIXTURE);
  fixture.devices["com.apple.CoreSimulator.SimRuntime.iOS-27-0"][2].state = "Booted";

  const device = selectSimulatorDevice(fixture, "IPHONE-18-MAX");
  assert.equal(device.udid, "IPHONE-18-MAX");
  assert.equal(device.name, "iPhone 18 Pro Max");
});

test("selectSimulatorDevice rejects unknown or unavailable --udid", () => {
  assert.throws(
    () => selectSimulatorDevice(SIMCTL_FIXTURE, "IPHONE-UNAVAILABLE"),
    /Requested simulator UDID "IPHONE-UNAVAILABLE"/,
  );
  assert.throws(
    () => selectSimulatorDevice(SIMCTL_FIXTURE, "MISSING-UDID"),
    /Requested simulator UDID "MISSING-UDID"/,
  );
});

test("selectSimulatorDevice throws when no available iPhone simulator exists", () => {
  assert.throws(
    () =>
      selectSimulatorDevice({
        devices: {
          "com.apple.CoreSimulator.SimRuntime.iOS-27-0": [
            {
              udid: "IPAD-ONLY",
              name: "iPad Air",
              state: "Shutdown",
              isAvailable: true,
              deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPad-Air",
            },
          ],
        },
      }),
    /No available iPhone Simulator found/,
  );
});

test("computeNativeFingerprint is deterministic and ignores key order and non-dependency package fields", () => {
  const appA = {
    expo: {
      name: "Nightswatch",
      ios: { bundleIdentifier: "dev.nightswatch.mobile", supportsTablet: true },
      plugins: ["expo-router", "expo-secure-store"],
    },
  };
  const appB = {
    expo: {
      plugins: ["expo-router", "expo-secure-store"],
      ios: { supportsTablet: true, bundleIdentifier: "dev.nightswatch.mobile" },
      name: "Nightswatch",
    },
  };
  const pkgA = {
    name: "@nightswatch/mobile",
    version: "0.1.0",
    scripts: { start: "expo start" },
    dependencies: { expo: "~58.1.4", "expo-router": "~58.1.1" },
    devDependencies: { vitest: "^3.1.1" },
  };
  const pkgB = {
    name: "@nightswatch/mobile",
    version: "0.2.0",
    scripts: { start: "expo start --clear" },
    dependencies: { "expo-router": "~58.1.1", expo: "~58.1.4" },
    devDependencies: { vitest: "^3.2.0", typescript: "^5.8.2" },
  };

  const hashA = computeNativeFingerprint(appA, pkgA);
  const hashB = computeNativeFingerprint(appB, pkgB);
  assert.match(hashA, /^[0-9a-f]{64}$/);
  assert.equal(hashA, hashB);
});

test("computeNativeFingerprint changes when app.json or package.json dependencies change", () => {
  const baseApp = {
    expo: {
      name: "Nightswatch",
      ios: { bundleIdentifier: "dev.nightswatch.mobile" },
      plugins: ["expo-router"],
    },
  };
  const basePkg = {
    dependencies: { expo: "~58.1.4", "expo-router": "~58.1.1" },
  };

  const baseHash = computeNativeFingerprint(baseApp, basePkg);

  const pluginChanged = computeNativeFingerprint(
    {
      expo: {
        ...baseApp.expo,
        plugins: ["expo-router", "expo-camera"],
      },
    },
    basePkg,
  );
  assert.notEqual(pluginChanged, baseHash);

  const depChanged = computeNativeFingerprint(baseApp, {
    dependencies: { ...basePkg.dependencies, "expo-secure-store": "~58.0.4" },
  });
  assert.notEqual(depChanged, baseHash);

  const moduleHash = computeNativeFingerprint(baseApp, basePkg, {
    "nightswatch-browser/ios/NightswatchBrowserView.swift": "aaa",
  });
  assert.notEqual(moduleHash, baseHash);

  const moduleEditedHash = computeNativeFingerprint(baseApp, basePkg, {
    "nightswatch-browser/ios/NightswatchBrowserView.swift": "bbb",
  });
  assert.notEqual(moduleEditedHash, moduleHash);
});

test("selectSimulatorDevice prefers standard iPhones over foldable iPhone Duo unless requested via --udid", () => {
  const fixture = structuredClone(SIMCTL_FIXTURE);
  fixture.devices["com.apple.CoreSimulator.SimRuntime.iOS-27-1"] = [
    {
      udid: "IPHONE-DUO",
      name: "iPhone Duo",
      state: "Booted",
      isAvailable: true,
      deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-Duo",
    },
  ];

  const autoPicked = selectSimulatorDevice(fixture);
  assert.equal(autoPicked.udid, "IPHONE-18-PRO");
  assert.equal(autoPicked.name, "iPhone 18 Pro");

  const explicit = selectSimulatorDevice(fixture, "IPHONE-DUO");
  assert.equal(explicit.udid, "IPHONE-DUO");
  assert.equal(explicit.name, "iPhone Duo");
});
