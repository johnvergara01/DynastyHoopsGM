/**
 * Active storage namespace. Every league-scoped AsyncStorage key is prefixed
 * with a namespace so multiple saved leagues can coexist on one device:
 *  - 'dynastyhoopsgm:'  the legacy/primary slot (existing saves, zero migration)
 *  - 'dhgslot:<id>:'    additional slots (s1, s2, mp, ...)
 * Global keys (settings, theme, player id, the slot index itself) are NOT
 * namespaced. Only one league is active at a time; App.tsx switches the
 * namespace when the GM picks a different saved league.
 */
export const MAIN_STORAGE_NS = 'dynastyhoopsgm:';

let activeNamespace = MAIN_STORAGE_NS;

export function getActiveStorageNamespace(): string {
  return activeNamespace;
}

export function setActiveStorageNamespace(ns: string): void {
  activeNamespace = ns;
}
