import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import type { AuthUser } from '@/types/auth';

const ACCESS_TOKEN_KEY = 'karkaii_access_token';
const REFRESH_TOKEN_KEY = 'karkaii_refresh_token';
const USER_DATA_KEY = 'karkaii_user_data';
const REMEMBERED_EMAIL_KEY = 'karkaii_remembered_email';
const SESSION_ONLY_KEY = 'karkaii_session_only';

// MOBILE_PERSISTENT_CLEANUP_PROTECTION
const CLEANUP_REQUIRED_KEY = 'karkaii_cleanup_required';

// Web memory fallback if running in a web browser where SecureStore isn't native
// AUTH_STORAGE_ERROR_PROTECTION
const webStorage = {
  getItem: (key: string): string | null => {
    if (typeof window === 'undefined') return null;

    return window.localStorage.getItem(key);
  },

  setItem: (key: string, value: string): void => {
    if (typeof window === 'undefined') {
      throw new Error('Authentication storage is unavailable.');
    }

    window.localStorage.setItem(key, value);
  },

  removeItem: (key: string): void => {
    if (typeof window === 'undefined') {
      throw new Error('Authentication storage is unavailable.');
    }

    window.localStorage.removeItem(key);
  },
};

async function getItem(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    return webStorage.getItem(key);
  }
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    throw new Error('Unable to read secure authentication storage.');
  }
}

async function setItem(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    webStorage.setItem(key, value);
    return;
  }
  try {
    await SecureStore.setItemAsync(key, value);
  } catch {
    throw new Error('Unable to save secure authentication storage.');
  }
}

async function deleteItem(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    webStorage.removeItem(key);
    return;
  }
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    throw new Error('Unable to clear secure authentication storage.');
  }
}

export const tokenStorage = {
  async isCleanupRequired(): Promise<boolean> {
    return (await getItem(CLEANUP_REQUIRED_KEY)) !== null;
  },

  async setCleanupRequired(required: boolean): Promise<void> {
    if (required) {
      await setItem(CLEANUP_REQUIRED_KEY, '1');
    } else {
      await deleteItem(CLEANUP_REQUIRED_KEY);
    }
  },

  async getAccessToken(): Promise<string | null> {
    return getItem(ACCESS_TOKEN_KEY);
  },

  async getRefreshToken(): Promise<string | null> {
    return getItem(REFRESH_TOKEN_KEY);
  },

  async setTokens(accessToken: string, refreshToken?: string): Promise<void> {
    await setItem(ACCESS_TOKEN_KEY, accessToken);
    if (refreshToken) {
      await setItem(REFRESH_TOKEN_KEY, refreshToken);
    } else {
      await deleteItem(REFRESH_TOKEN_KEY);
    }
  },

  async clearTokens(): Promise<void> {
    const keys = [
      ACCESS_TOKEN_KEY,
      REFRESH_TOKEN_KEY,
      USER_DATA_KEY,
    ];

    let cleanupFailed = false;

    for (const key of keys) {
      try {
        await deleteItem(key);
      } catch {
        cleanupFailed = true;
      }
    }

    if (cleanupFailed) {
      throw new Error(
        'Unable to completely clear authentication credentials.',
      );
    }
  },

  async getStoredUser(): Promise<AuthUser | null> {
    const raw = await getItem(USER_DATA_KEY);
    if (!raw) return null;
    try {
      const parsed: unknown = JSON.parse(raw);

      if (
        !parsed ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed) ||
        !('id' in parsed) ||
        !('role' in parsed)
      ) {
        throw new Error('Invalid cached authentication user.');
      }

      return parsed as AuthUser;
    } catch {
      throw new Error('Saved authentication data is invalid.');
    }
  },

  async setStoredUser(user: AuthUser | null): Promise<void> {
    if (!user) {
      await deleteItem(USER_DATA_KEY);
    } else {
      await setItem(USER_DATA_KEY, JSON.stringify(user));
    }
  },

  /** "Remember Me" off: the session should end when the app is closed. */
  async isSessionOnly(): Promise<boolean> {
    return (await getItem(SESSION_ONLY_KEY)) === '1';
  },

  async setSessionOnly(on: boolean): Promise<void> {
    if (on) await setItem(SESSION_ONLY_KEY, '1');
    else await deleteItem(SESSION_ONLY_KEY);
  },

  async getRememberedEmail(): Promise<string | null> {
    return getItem(REMEMBERED_EMAIL_KEY);
  },

  async setRememberedEmail(email: string | null): Promise<void> {
    if (!email) {
      await deleteItem(REMEMBERED_EMAIL_KEY);
    } else {
      await setItem(REMEMBERED_EMAIL_KEY, email);
    }
  },
};
