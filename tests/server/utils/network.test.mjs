import os from 'node:os'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { isPrivateIpv4, isLoopbackAddress, getLanIpv4Addresses, getLanUrls } from '../../../server/utils/network.mjs'

const LAN_INTERFACES = {
  'Wi-Fi': [
    { address: '192.168.1.10', family: 'IPv4', internal: false },
    { address: 'fe80::1', family: 'IPv6', internal: false },
  ],
  'Ethernet': [
    { address: '10.0.0.20', family: 'IPv4', internal: false },
    { address: '192.168.1.10', family: 'IPv4', internal: false },
  ],
  'Loopback': [
    { address: '127.0.0.1', family: 'IPv4', internal: true },
    { address: '::1', family: 'IPv6', internal: true },
  ],
  'Public': [
    { address: '8.8.8.8', family: 'IPv4', internal: false },
  ],
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('network', () => {
  describe('isPrivateIpv4', () => {
    it('recognizes 10.0.0.0/8 as private', () => {
      expect(isPrivateIpv4('10.0.0.1')).toBe(true)
      expect(isPrivateIpv4('10.255.255.255')).toBe(true)
    })

    it('recognizes 172.16.0.0/12 as private', () => {
      expect(isPrivateIpv4('172.16.0.1')).toBe(true)
      expect(isPrivateIpv4('172.31.255.255')).toBe(true)
    })

    it('recognizes 192.168.0.0/16 as private', () => {
      expect(isPrivateIpv4('192.168.0.1')).toBe(true)
      expect(isPrivateIpv4('192.168.1.100')).toBe(true)
    })

    it('rejects public IPs', () => {
      expect(isPrivateIpv4('8.8.8.8')).toBe(false)
      expect(isPrivateIpv4('1.2.3.4')).toBe(false)
      expect(isPrivateIpv4('172.15.0.1')).toBe(false)
      expect(isPrivateIpv4('172.32.0.1')).toBe(false)
    })

    it('rejects non-IPv4 inputs', () => {
      expect(isPrivateIpv4('')).toBe(false)
      expect(isPrivateIpv4('not-an-ip')).toBe(false)
      expect(isPrivateIpv4('::1')).toBe(false)
      expect(isPrivateIpv4(null)).toBe(false)
    })

    it('rejects IPs with invalid octets', () => {
      expect(isPrivateIpv4('10.999.0.1')).toBe(false)
      expect(isPrivateIpv4('10.0.0.256')).toBe(false)
    })
  })

  describe('isLoopbackAddress', () => {
    it('recognizes 127.0.0.1 as loopback', () => {
      expect(isLoopbackAddress('127.0.0.1')).toBe(true)
    })

    it('recognizes ::1 as loopback', () => {
      expect(isLoopbackAddress('::1')).toBe(true)
    })

    it('recognizes localhost as loopback', () => {
      expect(isLoopbackAddress('localhost')).toBe(true)
    })

    it('strips ::ffff: prefix for IPv4-mapped IPv6', () => {
      expect(isLoopbackAddress('::ffff:127.0.0.1')).toBe(true)
    })

    it('rejects non-loopback addresses', () => {
      expect(isLoopbackAddress('192.168.1.1')).toBe(false)
      expect(isLoopbackAddress('10.0.0.1')).toBe(false)
    })

    it('handles empty / null input', () => {
      expect(isLoopbackAddress('')).toBe(false)
      expect(isLoopbackAddress(null)).toBe(false)
    })
  })

  describe('getLanIpv4Addresses', () => {
    it('returns only non-internal private IPv4 addresses, deduplicated', () => {
      vi.spyOn(os, 'networkInterfaces').mockReturnValue(LAN_INTERFACES)
      expect(getLanIpv4Addresses()).toEqual(['192.168.1.10', '10.0.0.20'])
    })

    it('returns an empty array when no interface qualifies', () => {
      vi.spyOn(os, 'networkInterfaces').mockReturnValue({ 'Loopback': LAN_INTERFACES.Loopback, 'Public': LAN_INTERFACES.Public })
      expect(getLanIpv4Addresses()).toEqual([])
    })
  })

  describe('getLanUrls', () => {
    it('returns URLs with the specified port', () => {
      vi.spyOn(os, 'networkInterfaces').mockReturnValue(LAN_INTERFACES)
      expect(getLanUrls(3000)).toEqual(['http://192.168.1.10:3000', 'http://10.0.0.20:3000'])
    })

    it('supports custom protocol', () => {
      vi.spyOn(os, 'networkInterfaces').mockReturnValue(LAN_INTERFACES)
      expect(getLanUrls(3000, 'https')).toEqual(['https://192.168.1.10:3000', 'https://10.0.0.20:3000'])
    })

    it('omits port when port is 0', () => {
      vi.spyOn(os, 'networkInterfaces').mockReturnValue(LAN_INTERFACES)
      expect(getLanUrls(0)).toEqual(['http://192.168.1.10', 'http://10.0.0.20'])
    })
  })
})
