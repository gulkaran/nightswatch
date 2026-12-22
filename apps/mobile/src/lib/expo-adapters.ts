import * as SecureStore from "expo-secure-store";
import { fetch as expoFetch } from "expo/fetch";
import type { SecureKeyValueStorage } from "./connection";
import type { SseFetchLike } from "./sse";

const KEYCHAIN_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

export const expoSecureStorage: SecureKeyValueStorage = {
  getItemAsync: (key) => SecureStore.getItemAsync(key, KEYCHAIN_OPTIONS),
  setItemAsync: (key, value) => SecureStore.setItemAsync(key, value, KEYCHAIN_OPTIONS),
  deleteItemAsync: (key) => SecureStore.deleteItemAsync(key, KEYCHAIN_OPTIONS),
};

export const expoStreamingFetch: SseFetchLike = (input, init) => expoFetch(input, init);
