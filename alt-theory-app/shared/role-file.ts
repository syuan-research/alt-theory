/**
 * Session-owned snapshot of a temporary role file (D).
 *
 * A temporary role is copied into the conversation records at creation so later
 * edits or removal of the source file never change what a saved or reopened
 * conversation uses or shows.
 */
export const ROLE_FILE_SNAPSHOT_NAME = "role-preset.md";
export const ROLE_FILE_META_NAME = "role-preset.json";

export interface RolePresetFileInfo {
  /** Original source file name, shown to the user. */
  displayName: string;
  /** SHA-256 of the saved snapshot content. */
  sha256: string | null;
  /** Records-relative path of the snapshot file. */
  path: string;
}
