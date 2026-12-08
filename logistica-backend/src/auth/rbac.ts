export const PERMISSIONS = ['deliveries.manage', 'crew.assign', 'fleet.manage', 'places.manage', 'reports.view'] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Presets shown on the Team and access screen. Only the owner manages the team itself. */
export const PRESETS: Record<string, Permission[]> = {
  dispatcher: ['deliveries.manage', 'crew.assign', 'places.manage'],
  fleet: ['fleet.manage', 'places.manage', 'reports.view'],
  full: [...PERMISSIONS],
};

export function resolvePermissions(preset?: string, permissions?: string[]): Permission[] | null {
  if (preset) return PRESETS[preset] ? [...PRESETS[preset]!] : null;
  if (!permissions) return [];
  const known = new Set<string>(PERMISSIONS);
  if (permissions.some((p) => !known.has(p))) return null;
  return [...new Set(permissions)] as Permission[];
}
