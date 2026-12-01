import { ApiError, apiRequest } from './authApi';

import {
  assertCredentialSession,
  credentialRequestOptions,
  type StudentCredentialSession,
} from './studentCredentialSession';

// STUDENT_CREDENTIAL_API_INTEGRATION

export interface CredentialAccount {
  userId: string;
  username: string | null;
  fullName: string | null;
  userType: string;
  status: string;
  mustChangePassword: boolean;
  passwordChangedAt: string | null;
  sharedAcrossSchools: boolean;
  canManageCredentials: boolean;
}

export interface AffectedStudent {
  studentId: string;
  fullName: string | null;
  admissionNo: string;
  status: string;
}

export interface ParentAccountImpact {
  affectedChildren: AffectedStudent[];
  affectedStudentIds: string[];
  affectedChildrenCount: number;
  isSharedParentAccount: boolean;
  requiresSharedAccountConfirmation: boolean;
}

export interface ParentCredentialAccount {
  guardianId: string;
  fullName: string;
  relation: string;
  account: CredentialAccount | null;
  impact: ParentAccountImpact | null;
}

export interface StudentCredentials {
  studentId: string;
  studentStatus: string;
  studentAccount: CredentialAccount | null;
  parentAccounts: ParentCredentialAccount[];
}

export interface ParentImpactConfirmation {
  expectedAffectedStudentIds: string[];
  confirmSharedAccount: boolean;
}

export type CredentialTarget =
  | {
      type: 'student';
      expectedUserId: string;
    }
  | {
      type: 'parent';
      guardianId: string;
      expectedUserId: string;
      impactConfirmation: ParentImpactConfirmation;
    };

export interface UpdateCredentialUsernamePayload {
  target: CredentialTarget;
  expectedUsername: string | null;
  username: string;
}

export type PasswordResetMode =
  | {
      mode: 'manual';
      password: string;
    }
  | {
      mode: 'generate';
    };

export interface ResetCredentialPasswordPayload {
  target: CredentialTarget;
  expectedUsername: string | null;
  expectedPasswordChangedAt: string | null;
  reset: PasswordResetMode;
}

export interface UsernameUpdateResult {
  userId: string;
  username: string;
  mustChangePassword: boolean;
}

export interface PasswordResetResult {
  userId: string;
  username: string | null;
  mustChangePassword: boolean;
  passwordChangedAt: string;
  temporaryPassword: string;
  refreshTokensRevoked: boolean;
}

function validateId(value: string): string {
  if (
    typeof value !== 'string' ||
    !/^[1-9]\d{0,18}$/.test(value) ||
    (
      value.length === 19 &&
      value > '9223372036854775807'
    )
  ) {
    throw new ApiError('Invalid account or student ID.', 400);
  }

  return value;
}

function validateExpectedUsername(
  value: string | null,
): string | null {
  if (
    value !== null &&
    (
      typeof value !== 'string' ||
      value.length > 50
    )
  ) {
    throw new ApiError(
      'Invalid current username. Reload the profile.',
      400,
    );
  }

  return value;
}

function normalizeUsername(value: string): string {
  const username = value.trim().toLowerCase();

  if (!/^[a-z0-9._-]{3,50}$/.test(username)) {
    throw new ApiError(
      'Username must contain 3 to 50 valid characters.',
      400,
    );
  }

  return username;
}

function validatePassword(value: string): string {
  if (
    typeof value !== 'string' ||
    value.length < 12 ||
    value.length > 128 ||
    value.trim().length < 12
  ) {
    throw new ApiError(
      'Password must contain 12 to 128 characters.',
      400,
    );
  }

  return value;
}

function validateTarget(
  studentId: string,
  target: CredentialTarget,
): CredentialTarget {
  const expectedUserId = validateId(
    target.expectedUserId,
  );

  if (target.type === 'student') {
    return {
      type: 'student',
      expectedUserId,
    };
  }

  if (target.type !== 'parent') {
    throw new ApiError('Invalid credential target.', 400);
  }

  const confirmation = target.impactConfirmation;

  if (
    !confirmation ||
    !Array.isArray(
      confirmation.expectedAffectedStudentIds,
    ) ||
    typeof confirmation.confirmSharedAccount !== 'boolean'
  ) {
    throw new ApiError(
      'Parent account confirmation is required.',
      400,
    );
  }

  const ids = confirmation.expectedAffectedStudentIds
    .map(validateId);

  if (
    ids.length < 1 ||
    ids.length > 100 ||
    new Set(ids).size !== ids.length ||
    !ids.includes(studentId)
  ) {
    throw new ApiError(
      'Parent relationships must be verified again.',
      409,
    );
  }

  if (
    ids.length > 1 &&
    confirmation.confirmSharedAccount !== true
  ) {
    throw new ApiError(
      'Confirm all affected children before continuing.',
      400,
    );
  }

  return {
    type: 'parent',
    guardianId: validateId(target.guardianId),
    expectedUserId,
    impactConfirmation: {
      expectedAffectedStudentIds: [...ids],
      confirmSharedAccount:
        confirmation.confirmSharedAccount,
    },
  };
}

// Prevent simultaneous credential mutations in this client.
let mutationInProgress = false;

async function executeCredentialMutation<T>(
  session: StudentCredentialSession,
  endpoint: string,
  method: 'PATCH' | 'POST',
  payload: unknown,
  validateResult: (result: T) => void,
): Promise<T> {
  if (mutationInProgress) {
    throw new ApiError(
      'Another credential operation is in progress.',
      409,
    );
  }

  mutationInProgress = true;

  const controller = new AbortController();

  let timer: ReturnType<typeof setTimeout> | undefined;
  let dispatched = false;
  let received = false;

  try {
    const options = await credentialRequestOptions(
      session,
    );

    timer = setTimeout(
      () => controller.abort(),
      30000,
    );

    dispatched = true;

    const result = await apiRequest<T>(
      endpoint,
      {
        ...options,
        method,
        signal: controller.signal,
        body: JSON.stringify(payload),
      },
    );

    received = true;

    await assertCredentialSession(session);

    validateResult(result);

    return result;

  } catch (error) {
    // A lost response does not prove that a write failed.
    if (
      dispatched &&
      (
        received ||
        controller.signal.aborted ||
        !(error instanceof ApiError) ||
        error.status === 0 ||
        error.status === 401 ||
        error.status === 408 ||
        error.status >= 500
      )
    ) {
      throw new ApiError(
        'The operation result could not be verified. ' +
        'Reload the credentials before attempting another change.',
        409,
      );
    }

    // Do not propagate raw response data or password values.
    if (error instanceof ApiError) {
      const messages: Record<number, string> = {
        400: 'Credential validation failed.',
        401: 'Your session expired. Please sign in again.',
        403: 'This credential operation is not permitted.',
        404: 'The linked account is unavailable.',
        409: 'Account information changed or the username is unavailable. Reload the credentials.',
        429: 'Too many credential operations. Please wait.',
      };

      throw new ApiError(
        messages[error.status] ??
          'Unable to complete the credential operation.',
        error.status,
      );
    }

    throw new ApiError(
      'Unable to verify the credential session.',
      409,
    );

  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }

    mutationInProgress = false;
  }
}

export const studentCredentialsApi = {

  async fetch(
    studentId: string,
    session: StudentCredentialSession,
  ): Promise<StudentCredentials> {
    const id = validateId(studentId);

    const options = await credentialRequestOptions(
      session,
    );

    const controller = new AbortController();

    const timer = setTimeout(
      () => controller.abort(),
      20000,
    );

    try {
      const result = await apiRequest<StudentCredentials>(
        `/api/students/${id}/credentials`,
        {
          ...options,
          method: 'GET',
          signal: controller.signal,
        },
      );

      await assertCredentialSession(session);

      if (
        !result ||
        String(result.studentId) !== id ||
        typeof result.studentStatus !== 'string' ||
        !Array.isArray(result.parentAccounts) ||
        !('studentAccount' in result)
      ) {
        throw new ApiError(
          'Unexpected student credential response.',
          409,
        );
      }

      return result;

    } finally {
      clearTimeout(timer);
    }
  },

  async updateUsername(
    studentId: string,
    payload: UpdateCredentialUsernamePayload,
    session: StudentCredentialSession,
  ): Promise<UsernameUpdateResult> {
    const id = validateId(studentId);

    const target = validateTarget(
      id,
      payload.target,
    );

    const username = normalizeUsername(
      payload.username,
    );

    const expectedUsername = validateExpectedUsername(
      payload.expectedUsername,
    );

    if (username === expectedUsername) {
      throw new ApiError(
        'New username must be different.',
        400,
      );
    }

    return executeCredentialMutation<UsernameUpdateResult>(
      session,
      `/api/students/${id}/credentials/username`,
      'PATCH',
      {
        target,
        expectedUsername,
        username,
      },
      result => {
        if (
          !result ||
          String(result.userId) !== target.expectedUserId ||
          result.username !== username ||
          typeof result.mustChangePassword !== 'boolean'
        ) {
          throw new Error('Unexpected username response.');
        }
      },
    );
  },

  async resetPassword(
    studentId: string,
    payload: ResetCredentialPasswordPayload,
    session: StudentCredentialSession,
  ): Promise<PasswordResetResult> {
    const id = validateId(studentId);

    const target = validateTarget(
      id,
      payload.target,
    );

    const expectedUsername = validateExpectedUsername(
      payload.expectedUsername,
    );

    const expectedPasswordChangedAt =
      payload.expectedPasswordChangedAt;

    if (
      expectedPasswordChangedAt !== null &&
      (
        typeof expectedPasswordChangedAt !== 'string' ||
        !Number.isFinite(
          Date.parse(expectedPasswordChangedAt),
        )
      )
    ) {
      throw new ApiError(
        'Invalid password revision. Reload credentials.',
        400,
      );
    }

    let reset: PasswordResetMode;

    if (payload.reset.mode === 'manual') {
      reset = {
        mode: 'manual',
        password: validatePassword(
          payload.reset.password,
        ),
      };
    } else if (payload.reset.mode === 'generate') {
      reset = {
        mode: 'generate',
      };
    } else {
      throw new ApiError(
        'Invalid password reset mode.',
        400,
      );
    }

    return executeCredentialMutation<PasswordResetResult>(
      session,
      `/api/students/${id}/credentials/reset-password`,
      'POST',
      {
        target,
        expectedUsername,
        expectedPasswordChangedAt,
        reset,
      },
      result => {
        if (
          !result ||
          String(result.userId) !== target.expectedUserId ||
          result.username !== expectedUsername ||
          result.mustChangePassword !== true ||
          result.refreshTokensRevoked !== true ||
          typeof result.passwordChangedAt !== 'string' ||
          !Number.isFinite(
            Date.parse(result.passwordChangedAt),
          ) ||
          typeof result.temporaryPassword !== 'string' ||
          result.temporaryPassword.length < 12 ||
          result.temporaryPassword.length > 128 ||
          (
            reset.mode === 'manual' &&
            result.temporaryPassword !== reset.password
          )
        ) {
          throw new Error('Unexpected password reset response.');
        }
      },
    );
  },
};
