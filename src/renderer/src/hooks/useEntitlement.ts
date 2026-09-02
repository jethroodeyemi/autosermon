/**
 * Feature gating for the renderer.
 *
 * These decide what the UI *offers*. They are not security — the gateway
 * re-checks every entitlement before it spends anything, because everything in
 * this process runs on the operator's machine.
 *
 * Gate what a click would START. Never gate what is already on screen: a plan
 * that lapses mid-service must not blank the projector.
 */
import { useStore } from '@/store'
import {
  atDeviceLimit,
  effectivePlan,
  gate,
  remaining,
  usedFraction,
  type FeatureId,
  type GateResult,
  type Plan
} from '@shared/entitlements'

/** The gate verdict for one feature, recomputed as the account changes. */
export function useEntitlement(feature: FeatureId, metered?: 'credits' | 'minutes'): GateResult {
  const account = useStore((s) => s.account)
  return gate(account, feature, metered)
}

/** Convenience for the common `allowed` check. */
export function useCan(feature: FeatureId, metered?: 'credits' | 'minutes'): boolean {
  return useEntitlement(feature, metered).allowed
}

/** The plan whose limits are actually in force right now. */
export function usePlan(): Plan {
  const account = useStore((s) => s.account)
  return effectivePlan(account)
}

export interface Allowance {
  used: number
  cap: number
  left: number
  /** 0–1, for meters. */
  fraction: number
}

export function useAllowance(metered: 'credits' | 'minutes'): Allowance {
  const account = useStore((s) => s.account)
  const plan = effectivePlan(account)
  const cap = metered === 'credits' ? plan.limits.aiCredits : plan.limits.cloudMinutes
  const used = metered === 'credits' ? account.usage.credits : account.usage.minutes
  return { used, cap, left: remaining(account, metered), fraction: usedFraction(account, metered) }
}

export function useAtDeviceLimit(): boolean {
  const account = useStore((s) => s.account)
  return atDeviceLimit(account)
}
