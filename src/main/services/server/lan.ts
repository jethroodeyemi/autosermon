/**
 * The addresses a phone or TV on the church network can reach this computer
 * at, best first.
 *
 * The first address the system lists is often not one: WSL, Hyper-V, Docker,
 * VirtualBox and VMware each add a network that exists only inside this
 * computer, and a VPN adds one that exists only through the tunnel. Offering
 * one of those as "the address" sends every device in the room to a page
 * that never loads. They go last, and among the rest the ranges a building's
 * own network uses (192.168, then 10) come before 172.16–31, where the
 * virtual networks usually sit.
 */
import type { NetworkInterfaceInfo } from 'node:os'

/** Adapters that are not the building's network, by the names Windows, Linux and macOS give them. */
const VIRTUAL =
  /^(vethernet|virtualbox|vmware|vmnet|vboxnet|docker|br-|veth|virbr|lxcbr|lxdbr|podman|cni|flannel|tailscale|zerotier|zt|wg|tun|tap|utun|awdl|llw|bridge|anpi|ap\d|bluetooth)/i

const rangeRank = (address: string): number =>
  address.startsWith('192.168.') ? 0 : address.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(address) ? 3 : 2

export const lanAddresses = (interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>): string[] => {
  const found: Array<{ address: string; rank: number }> = []
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.internal) continue
      // Node <18 reported family as the number 4; both shapes are accepted.
      if (entry.family !== 'IPv4' && (entry.family as string | number) !== 4) continue
      if (!entry.address || entry.address.startsWith('169.254.')) continue
      found.push({ address: entry.address, rank: (VIRTUAL.test(name.trim()) ? 10 : 0) + rangeRank(entry.address) })
    }
  }
  return found.sort((a, b) => a.rank - b.rank).map((f) => f.address)
}
