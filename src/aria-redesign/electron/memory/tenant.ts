export interface MemoryTenantConfig {
  /** Freeze the creator's style ledger even when the active operator is owner. */
  freeze_owner_stylometry: boolean
  /** Stable tenant/operator identifier. `owner` is the creator. */
  active_operator: string
}

export const DEFAULT_MEMORY_TENANT_CONFIG: MemoryTenantConfig = {
  freeze_owner_stylometry: false,
  active_operator: 'owner',
}

export function normalizeMemoryTenantConfig(
  value?: Partial<MemoryTenantConfig> | null,
): MemoryTenantConfig {
  const active = typeof value?.active_operator === 'string'
    ? value.active_operator.trim()
    : ''
  return {
    freeze_owner_stylometry: value?.freeze_owner_stylometry === true,
    active_operator: active || DEFAULT_MEMORY_TENANT_CONFIG.active_operator,
  }
}

export function isOwnerTenant(config: MemoryTenantConfig): boolean {
  return config.active_operator === 'owner'
}
