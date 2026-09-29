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
import { CLOUD_LIVE } from '@shared/cloud'
import {
  atDeviceLimit,
  effectivePlan,
  gate,
  remaining,
  sellablePlans,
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

/**
 * The gate for a feature whose cost is an AI completion.
 *
 * Only AutoSermon's own hosted tier spends the subscription. A church using
 * its own OpenAI or Gemini key is paying that bill directly, so gating them
 * would be charging them twice for nothing — and the main process already
 * draws this line before it spends anything, gating a completion only when
 * the provider is `cloud`.
 *
 * The Bible tabs each carried their own copy of this; the assistant did not,
 * so a church on its own key found the assistant locked with "Included with a
 * paid plan" while the very same key answered in the Bible tab beside it.
 */
export function useAiEntitlement(feature: FeatureId, metered?: 'credits' | 'minutes'): GateResult {
  const account = useStore((s) => s.account)
  // Cloud is only ever in use while it is live; until then no AI feature is
  // plan-locked, and an unconnected one says it needs a provider instead.
  const usesOurCloud = useStore((s) => CLOUD_LIVE && s.settings?.ai.defaultProvider === 'cloud')
  const verdict = gate(account, feature, metered)
  return usesOurCloud ? verdict : { ...verdict, allowed: true }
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

export interface DeviceSeats {
  /** Devices signed in against the account, this computer included. */
  used: number
  /** Seats the plan in force covers. */
  cap: number
  /** 0-1, for the meter. */
  fraction: number
  /** No seat is free, so the gateway refuses the next computer to sign in. */
  atLimit: boolean
  /**
   * More devices than the plan covers. A downgrade leaves this: the seats
   * already taken keep working, and only the next sign-in is refused.
   */
  overLimit: boolean
  /** Cheapest plan on sale with more seats, or null at the top of the ladder. */
  moreSeats: Plan | null
}

/**
 * The device allowance, which is the one limit the app cannot show a meter of
 * from its own knowledge: the count comes from the gateway, which sees every
 * computer on the account, and this process only ever sees itself.
 */
export function useDeviceSeats(): DeviceSeats {
  const account = useStore((s) => s.account)
  const plan = effectivePlan(account)
  const cap = plan.limits.devices
  const used = account.usage.devices
  return {
    used,
    cap,
    fraction: cap > 0 ? Math.min(1, used / cap) : 0,
    atLimit: atDeviceLimit(account),
    overLimit: used > cap,
    // sellablePlans() is cheapest first, so this is the smallest step up.
    moreSeats: sellablePlans().find((p) => p.limits.devices > cap) ?? null
  }
}
