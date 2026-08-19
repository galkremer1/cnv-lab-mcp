import { describe, expect, it } from 'vitest';

import { itemMatchesRequirements, matchedCapabilities } from '../src/matching.js';

const sriovItem = {
  reservationItemId: 65,
  itemId: 59,
  itemtype: 'Peripheral',
  name: 'bm18b-tlv2',
  comment: 'SR-IOV, Jumbo, VLAN, IPv6 compact cluster',
};

describe('matching', () => {
  it('matches free-text comments', () => {
    expect(itemMatchesRequirements(sriovItem, { text: 'SR-IOV' })).toBe(true);
    expect(itemMatchesRequirements(sriovItem, { sriov: true })).toBe(true);
    expect(itemMatchesRequirements(sriovItem, { gpu: true })).toBe(false);
    expect(itemMatchesRequirements(sriovItem, { tags: ['jumbo', 'vlan'] })).toBe(true);
  });

  it('ranks matched capabilities from comments', () => {
    const caps = matchedCapabilities(sriovItem, { tags: ['jumbo'] });
    expect(caps).toEqual(expect.arrayContaining(['sriov', 'jumbo', 'vlan', 'ipv6']));
  });
});
