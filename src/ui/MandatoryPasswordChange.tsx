import React, { useRef, useState } from 'react';

import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';

import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';

import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/ui/basics';

import {
  ApiError,
  authApi,
  getSessionGeneration,
} from '@/services/api/authApi';

import { tokenStorage } from '@/services/api/tokenStorage';

interface PasswordFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  current?: boolean;
}

function PasswordField({
  label,
  value,
  onChange,
  disabled,
  current = false,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);

  return (
    <View className="mb-4">
      <Text className="mb-1.5 text-xs font-semibold text-[#202C4B] dark:text-[#EFEFF2]">
        {label}
      </Text>

      <View className="flex-row items-center rounded-xl border border-slate-200 dark:border-[#322D46] bg-white dark:bg-[#131022] px-3.5">
        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder={label}
          placeholderTextColor="#94a3b8"
          secureTextEntry={!visible}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!disabled}
          autoComplete={
            current ? 'current-password' : 'new-password'
          }
          textContentType={
            current ? 'password' : 'newPassword'
          }
          accessibilityLabel={label}
          className="flex-1 py-3 text-sm text-[#202C4B] dark:text-[#EFEFF2]"
        />

        <Pressable
          disabled={disabled}
          onPress={() => setVisible((previous) => !previous)}
          accessibilityRole="button"
          accessibilityLabel={
            visible ? `Hide ${label}` : `Show ${label}`
          }
          hitSlop={10}
        >
          <Feather
            name={visible ? 'eye' : 'eye-off'}
            size={18}
            color="#6A7287"
          />
        </Pressable>
      </View>
    </View>
  );
}

// MOBILE_MANDATORY_PASSWORD_CHANGE_SCREEN
export default function MandatoryPasswordChange() {
  const {
    user,
    isAuthenticated,
    mustChangePassword,
    passwordPolicyKnown,
    isForegroundVerificationRequired,
    sessionRecoveryError,
    sessionCleanupRequired,
    logout,
  } = useAuth();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [signOutOnly, setSignOutOnly] = useState(false);

  const actionRef = useRef(false);

  const clearPasswords = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmation('');
  };

  const sessionUnavailable =
    !isAuthenticated ||
    !passwordPolicyKnown ||
    !mustChangePassword ||
    isForegroundVerificationRequired ||
    sessionRecoveryError !== null ||
    sessionCleanupRequired;

  const validate = (): string | null => {
    if (!currentPassword || currentPassword.length > 200) {
      return 'Enter a valid current password.';
    }

    if (newPassword.length < 8 || newPassword.length > 128) {
      return 'New password must contain 8 to 128 characters.';
    }

    if (currentPassword === newPassword) {
      return 'New password must be different from the current password.';
    }

    if (newPassword !== confirmation) {
      return 'New passwords do not match.';
    }

    return null;
  };

  const submit = async () => {
    if (
      actionRef.current ||
      signOutOnly ||
      sessionUnavailable ||
      !user
    ) {
      return;
    }

    const validationError = validate();

    if (validationError) {
      setError(validationError);
      return;
    }

    actionRef.current = true;
    setBusy(true);
    setError(null);

    const expectedGeneration = getSessionGeneration();
    const expectedUserId = String(user.id);

    let passwordChanged = false;

    try {
      const [accessToken, storedUser] = await Promise.all([
        tokenStorage.getAccessToken(),
        tokenStorage.getStoredUser(),
      ]);

      if (
        !accessToken ||
        !storedUser ||
        String(storedUser.id) !== expectedUserId ||
        storedUser.mustChangePassword !== true ||
        getSessionGeneration() !== expectedGeneration
      ) {
        throw new ApiError(
          'Your session has changed. Please sign in again.',
          401,
        );
      }

      await authApi.changePassword(
        {
          currentPassword,
          newPassword,
        },
        accessToken,
      );

      passwordChanged = true;

      clearPasswords();
      setSignOutOnly(true);

      // Never sign out a newer authentication session.
      if (getSessionGeneration() !== expectedGeneration) {
        return;
      }

      // The backend revokes previous sessions on success.
      // Existing logout handles verified local credential cleanup.
      await logout();

    } catch (failure) {
      if (passwordChanged) {
        setSignOutOnly(true);

        setError(
          'Password changed successfully. Please complete Sign Out and sign in using your new password.',
        );

        return;
      }

      if (getSessionGeneration() !== expectedGeneration) {
        clearPasswords();
        setSignOutOnly(true);

        setError(
          'Your authentication session has changed. Please sign in again.',
        );

        return;
      }

      if (failure instanceof ApiError) {
        if (failure.status === 401 || failure.status === 403) {
          clearPasswords();
          setSignOutOnly(true);

          setError(
            'Authentication could not be verified. Please sign out and sign in again.',
          );

        } else if (
          failure.status === 0 ||
          failure.status === 408 ||
          failure.status >= 500
        ) {
          // The server may have committed the password change
          // before the response was interrupted. Do not replay.
          clearPasswords();
          setSignOutOnly(true);

          setError(
            'The password change result could not be confirmed. Sign out and try signing in with your new password. If it does not work, contact the school office.',
          );

        } else if (failure.status === 429) {
          setError(
            'Too many requests. Please wait before trying again.',
          );

        } else {
          setError(
            'Password change was rejected. Check your current password and the password requirements.',
          );
        }
      } else {
        clearPasswords();
        setSignOutOnly(true);

        setError(
          'Unable to complete password verification safely. Please sign out and sign in again.',
        );
      }

    } finally {
      actionRef.current = false;
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    if (actionRef.current) return;

    actionRef.current = true;
    setBusy(true);
    setSignOutOnly(true);

    clearPasswords();
    setError(null);

    try {
      await logout();
    } catch {
      setError(
        'Unable to clear the saved session completely. Please try Sign Out again.',
      );
    } finally {
      actionRef.current = false;
      setBusy(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-[#f4f6fb] dark:bg-[#0F0C1C]">
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        className="flex-1"
      >
        <ScrollView
          contentContainerClassName="p-5 pb-12 flex-grow justify-center"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View className="mb-6 items-center">
            <Image
              source={require('../../assets/karkaii-logo.png')}
              style={{ width: 180, height: 46 }}
              resizeMode="contain"
            />
          </View>

          <View className="rounded-2xl border border-slate-100 dark:border-[#262038] bg-white dark:bg-[#131022] p-6">

            <View className="mb-4 items-center">
              <View className="h-16 w-16 items-center justify-center rounded-full bg-blue-50 dark:bg-[#262038]">
                <Feather
                  name="shield"
                  size={30}
                  color="#3D5EE1"
                />
              </View>
            </View>

            <Text className="text-center text-2xl font-bold text-[#202C4B] dark:text-[#EFEFF2]">
              Change Password
            </Text>

            <Text className="mb-6 mt-2 text-center text-sm text-[#515B73] dark:text-[#B9B7C0]">
              For your account security, please change your temporary password to continue.
            </Text>

            {error ? (
              <View className="mb-4 rounded-xl border border-red-200 bg-red-50 dark:border-[#3d3756] dark:bg-[#2e1a22] p-3">
                <Text
                  accessibilityLiveRegion="polite"
                  className="text-xs font-medium text-red-700 dark:text-red-300"
                >
                  {error}
                </Text>
              </View>
            ) : null}

            {!signOutOnly && !sessionUnavailable ? (
              <>
                <PasswordField
                  label="Current password"
                  value={currentPassword}
                  onChange={setCurrentPassword}
                  disabled={busy}
                  current
                />

                <PasswordField
                  label="New password"
                  value={newPassword}
                  onChange={setNewPassword}
                  disabled={busy}
                />

                <PasswordField
                  label="Confirm new password"
                  value={confirmation}
                  onChange={setConfirmation}
                  disabled={busy}
                />

                <View className="mb-5 rounded-xl bg-slate-50 dark:bg-[#262038] p-4">
                  <Text className="mb-2 text-xs font-semibold text-[#202C4B] dark:text-[#EFEFF2]">
                    Password requirements
                  </Text>

                  {[
                    '8 to 128 characters',
                    'Different from your current password',
                    'Both new passwords must match',
                  ].map((requirement) => (
                    <View
                      key={requirement}
                      className="mb-1.5 flex-row items-center"
                    >
                      <Feather
                        name="check-circle"
                        size={13}
                        color="#3D5EE1"
                      />

                      <Text className="ml-2 flex-1 text-xs text-[#515B73] dark:text-[#B9B7C0]">
                        {requirement}
                      </Text>
                    </View>
                  ))}
                </View>

                <Button
                  label={
                    busy
                      ? 'Changing password...'
                      : 'Change Password'
                  }
                  onPress={submit}
                  loading={busy}
                />
              </>
            ) : null}

            {sessionUnavailable && !signOutOnly ? (
              <Text className="mb-4 text-center text-sm text-[#515B73] dark:text-[#B9B7C0]">
                Your session must be verified before changing your password.
              </Text>
            ) : null}

            <Pressable
              disabled={busy}
              onPress={() => void handleSignOut()}
              accessibilityRole="button"
              className="mt-4 items-center rounded-xl border border-slate-200 dark:border-[#322D46] py-3.5"
            >
              <Text className="text-sm font-semibold text-[#515B73] dark:text-[#B9B7C0]">
                Sign Out
              </Text>
            </Pressable>

          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}