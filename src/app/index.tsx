import { Redirect } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';

export default function Index() {
  const {
    isAuthenticated,
    isLoading,
    mustChangePassword,
    passwordPolicyKnown,
  } = useAuth();

  if (isLoading) {
    return null;
  }

  if (!isAuthenticated) {
    return <Redirect href="/(auth)/login" />;
  }

  // Fail closed if the backend password policy is unknown.
  // RootNavigator displays the recovery interface.
  if (!passwordPolicyKnown) {
    return null;
  }

  if (mustChangePassword) {
    return <Redirect href="/change-password" />;
  }

  return <Redirect href="/(app)" />;
}