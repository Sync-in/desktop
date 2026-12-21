export function formatSyncInode(ino: bigint): string {
  return BigInt.asUintN(64, ino).toString()
}

export function normalizeSnapshotInode(value: unknown): string | null {
  // An unsafe legacy number may have been rounded to a different file's inode.
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value)
  return typeof value === 'string' ? value : null
}
