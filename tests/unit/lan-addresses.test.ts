/**
 * The address the LAN pages are offered at is the building's network, not one
 * that exists only inside this computer.
 *
 * On a PC with WSL, Docker or a VM installed, the first adapter the system
 * lists can be a virtual one, and every phone in the room was sent to a page
 * that never loaded.
 */
import { describe, expect, it } from 'vitest'
import type { NetworkInterfaceInfo } from 'node:os'
import { lanAddresses } from '../../src/main/services/server/lan'

const v4 = (address: string, internal = false): NetworkInterfaceInfo => ({
  address,
  netmask: '255.255.255.0',
  family: 'IPv4',
  mac: '00:00:00:00:00:00',
  internal,
  cidr: `${address}/24`
})

describe('the address offered to the room', () => {
  it('puts the Windows Wi-Fi ahead of WSL and Hyper-V', () => {
    expect(
      lanAddresses({
        'vEthernet (WSL (Hyper-V firewall))': [v4('172.29.64.1')],
        'vEthernet (Default Switch)': [v4('172.20.16.1')],
        'Wi-Fi': [v4('192.168.1.42')],
        'Loopback Pseudo-Interface 1': [v4('127.0.0.1', true)]
      })[0]
    ).toBe('192.168.1.42')
  })

  it('puts a Linux ethernet port ahead of Docker and libvirt', () => {
    expect(
      lanAddresses({
        docker0: [v4('172.17.0.1')],
        virbr0: [v4('192.168.122.1')],
        enp3s0: [v4('10.0.4.20')],
        lo: [v4('127.0.0.1', true)]
      })
    ).toEqual(['10.0.4.20', '192.168.122.1', '172.17.0.1'])
  })

  it('puts a Mac’s Wi-Fi ahead of its bridges and tunnels', () => {
    expect(lanAddresses({ bridge100: [v4('192.168.64.1')], utun4: [v4('100.101.1.2')], en0: [v4('192.168.0.12')] })[0]).toBe(
      '192.168.0.12'
    )
  })

  it('still offers a virtual network when it is the only one', () => {
    expect(lanAddresses({ 'vEthernet (Default Switch)': [v4('172.20.16.1')] })).toEqual(['172.20.16.1'])
  })

  it('never offers loopback, link-local or IPv6', () => {
    expect(
      lanAddresses({
        lo: [v4('127.0.0.1', true)],
        eth0: [v4('169.254.10.2'), { ...v4('fe80::1'), family: 'IPv6', scopeid: 1 } as NetworkInterfaceInfo]
      })
    ).toEqual([])
  })
})
