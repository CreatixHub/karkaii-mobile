import '../global.css';

import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Stack } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from '@/core/auth/AuthProvider';
import { DataProvider } from '@/core/DataProvider';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { ToastProvider } from '@/ui/Toast';

function ForegroundVerifyingChip() {
  const [show, setShow] = useState(false);

  React.useEffect(() => {
    const timer = setTimeout(() => setShow(true), 700);
    return () => clearTimeout(timer);
  }, []);

  return (
    <View
      style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 96 }}
      accessibilityViewIsModal
    >
      {show ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: '#FFFFFF',
            borderRadius: 999,
            paddingVertical: 10,
            paddingHorizontal: 16,
            elevation: 6,
          }}
        >
          <ActivityIndicator size="small" color="#2563EB" />
          <Text style={{ marginLeft: 10, color: '#334155', fontWeight: '600' }}>
            Verifying session...
          </Text>
        </View>
      ) : null}
    </View>
  );
}

// MOBILE_FOREGROUND_ACCESS_RESTRICTION
function RootNavigator() {
  const {
    isAuthenticated,
    isLoading,
    mustChangePassword,
    passwordPolicyKnown,
    isForegroundVerificationRequired,
    sessionRecoveryError,
    sessionCleanupRequired,
    revalidateSession,
    logout,
  } = useAuth();

  // MOBILE_SESSION_RECOVERY_CONTROLS
  const [recoveryBusy, setRecoveryBusy] = useState(false);

  const [controlError, setControlError] =
    useState<string | null>(null);

  const recoveryActionRef = useRef(false);

  const handleRetry = async () => {
    if (
      recoveryActionRef.current ||
      sessionCleanupRequired
    ) return;

    recoveryActionRef.current = true;
    setRecoveryBusy(true);
    setControlError(null);

    try {
      await revalidateSession();
    } catch {
      setControlError(
        'Verification could not be completed. Please try again.',
      );
    } finally {
      recoveryActionRef.current = false;
      setRecoveryBusy(false);
    }
  };

  const handleSignOut = async () => {
    if (recoveryActionRef.current) return;

    recoveryActionRef.current = true;
    setRecoveryBusy(true);
    setControlError(null);

    try {
      await logout();
    } catch {
      setControlError(
        'Unable to completely clear the saved session. Please try signing out again.',
      );
    } finally {
      recoveryActionRef.current = false;
      setRecoveryBusy(false);
    }
  };

  if (isLoading) return null;

  // MOBILE_MANDATORY_PASSWORD_ROUTE_PROTECTION
  const passwordChangeRequired =
    isAuthenticated &&
    passwordPolicyKnown &&
    mustChangePassword;

  const passwordPolicyUnavailable =
    isAuthenticated &&
    !passwordPolicyKnown;

  const dashboardAllowed =
    isAuthenticated &&
    passwordPolicyKnown &&
    !mustChangePassword;

  const recoveryRequired =
    passwordPolicyUnavailable ||
    sessionCleanupRequired ||
    sessionRecoveryError !== null ||
    controlError !== null;

  const verificationRequired =
    recoveryRequired ||
    recoveryBusy ||
    (
      isAuthenticated &&
      isForegroundVerificationRequired
    );

  return (
    <>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Protected guard={!isAuthenticated}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>

        <Stack.Protected guard={passwordChangeRequired}>
          <Stack.Screen name="change-password" />
        </Stack.Protected>

        <Stack.Protected guard={dashboardAllowed}>
          <Stack.Screen name="(app)" />
        </Stack.Protected>
      </Stack>

      {/* Routine re-verification (e.g. back from the photo picker): an invisible touch blocker with a small, delayed spinner instead of a full screen. */}
      <Modal
        visible={verificationRequired && !recoveryRequired && !recoveryBusy}
        transparent
        animationType="none"
        onRequestClose={() => {}}
      >
        <ForegroundVerifyingChip />
      </Modal>

      {/* Full-screen state only when verification genuinely failed or recovery is running. */}
      <Modal
        visible={recoveryRequired || recoveryBusy}
        transparent={false}
        animationType="none"
        presentationStyle="fullScreen"
        onRequestClose={() => {}}
      >
        <View
          style={verificationStyles.container}
          accessibilityViewIsModal
        >
          <View style={verificationStyles.card}>
            {recoveryBusy || !recoveryRequired ? (
              <>
                <ActivityIndicator
                  size="large"
                  color="#2563EB"
                />

                <Text style={verificationStyles.title}>
                  Verifying session
                </Text>

                <Text style={verificationStyles.description}>
                  Please wait while we securely verify your school account.
                </Text>
              </>
            ) : (
              <>
                <Text style={verificationStyles.title}>
                  Session verification unavailable
                </Text>

                <Text style={verificationStyles.description}>
                  {sessionCleanupRequired
                    ? 'Your saved session must be cleared. Please complete Sign Out.'
                    : sessionRecoveryError ??
                      controlError ??
                      (passwordPolicyUnavailable
                        ? 'Your password security policy could not be verified. Please try again or sign out.'
                        : null)}
                </Text>

                {!sessionCleanupRequired && (
                  <Pressable
                    accessibilityRole="button"
                    disabled={recoveryBusy}
                    onPress={() => void handleRetry()}
                    style={verificationStyles.retryButton}
                  >
                    <Text style={verificationStyles.retryText}>
                      Try Again
                    </Text>
                  </Pressable>
                )}

                <Pressable
                  accessibilityRole="button"
                  disabled={recoveryBusy}
                  onPress={() => void handleSignOut()}
                  style={verificationStyles.signOutButton}
                >
                  <Text style={verificationStyles.signOutText}>
                    Sign Out
                  </Text>
                </Pressable>
              </>
            )}
          </View>
        </View>
      </Modal>
    </>
  );
}

const verificationStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 28,
    alignItems: 'center',
  },
  title: {
    marginTop: 20,
    fontSize: 20,
    fontWeight: '600',
    color: '#0F172A',
    textAlign: 'center',
  },
  retryButton: {
    width: '100%',
    backgroundColor: '#2563EB',
    borderRadius: 12,
    paddingVertical: 14,
    marginTop: 24,
    alignItems: 'center',
  },
  retryText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '600',
  },
  signOutButton: {
    width: '100%',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingVertical: 14,
    marginTop: 12,
    alignItems: 'center',
  },
  signOutText: {
    color: '#334155',
    fontSize: 15,
    fontWeight: '600',
  },
  description: {
    marginTop: 12,
    fontSize: 14,
    lineHeight: 22,
    color: '#64748B',
    textAlign: 'center',
  },
});

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
        <DataProvider>
          <AuthProvider>
            <ToastProvider>
              <RootNavigator />
            </ToastProvider>
          </AuthProvider>
        </DataProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
