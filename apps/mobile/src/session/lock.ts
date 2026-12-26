// The Face ID lock. It's off until the lock is built, and only this file changes then.

export async function lockEnabled(): Promise<boolean> {
  return false;
}

/** Asks the person to unlock. True means they did. */
export async function unlock(): Promise<boolean> {
  return true;
}
