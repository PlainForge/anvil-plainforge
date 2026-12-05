export function errorMessage(err) {
  if (!err) return 'Something went wrong.';
  const code = err.code || '';
  // The SDK appends the HTTP status, e.g. "… [400]"; drop it for display.
  if (code.startsWith('functions/') && err.message) return err.message.replace(/\s*\[\d{3}\]$/, '');
  if (code === 'permission-denied' || code === 'firestore/permission-denied') return "You don't have permission to do that.";
  if (code === 'unavailable') return 'You appear to be offline. Changes will sync when you reconnect.';
  if (code === 'auth/user-disabled') return 'This account has been disabled.';
  if (code === 'auth/network-request-failed') return 'Network error. Check your connection.';
  if (code === 'auth/account-exists-with-different-credential') return 'An account already exists with this email using another sign-in method.';
  return err.message || 'Something went wrong.';
}
