export const MAX_UNBLOCK_RECOVERY_ATTEMPTS = 2;

export function canAttemptUnblockRecovery(attempts: number): boolean {
  return attempts < MAX_UNBLOCK_RECOVERY_ATTEMPTS;
}

export function shouldApplyRecoveredSource(
  failedUrl: string,
  currentUrl: string,
  recoveredUrl: string | null | undefined,
): boolean {
  return Boolean(
    failedUrl &&
      recoveredUrl &&
      recoveredUrl !== failedUrl &&
      currentUrl === failedUrl,
  );
}
