export type ClusterRequirements = {
  tags?: string[];
  text?: string;
  min_nodes?: number;
  sriov?: boolean;
  gpu?: boolean;
};

export type ReservableItem = {
  reservationItemId: number;
  itemId: number;
  itemtype: string;
  name: string;
  comment: string;
};

function haystack(item: ReservableItem): string {
  return `${item.name} ${item.comment}`.toLowerCase().replace(/[-_]/g, '');
}

function includesAll(text: string, terms: string[]): boolean {
  return terms.every((term) => text.includes(term.toLowerCase().replace(/[-_]/g, '')));
}

export function itemMatchesRequirements(
  item: ReservableItem,
  requirements: ClusterRequirements | undefined,
): boolean {
  if (!requirements) {
    return true;
  }
  const text = haystack(item);

  if (requirements.text && !includesAll(text, requirements.text.split(/\s+/).filter(Boolean))) {
    const needle = requirements.text.toLowerCase();
    if (!text.includes(needle)) {
      return false;
    }
  }

  if (requirements.tags && requirements.tags.length > 0) {
    if (!requirements.tags.every((tag) => text.includes(tag.toLowerCase().replace(/[-_]/g, '')))) {
      return false;
    }
  }

  if (requirements.sriov && !text.includes('sriov')) {
    return false;
  }
  if (requirements.gpu && !text.includes('gpu')) {
    return false;
  }

  if (typeof requirements.min_nodes === 'number') {
    const match = text.match(/(\d+)\s*(?:nodes?|hosts?)/i);
    if (match) {
      const nodes = Number(match[1]);
      if (nodes < requirements.min_nodes) {
        return false;
      }
    }
  }

  return true;
}

export function matchedCapabilities(
  item: ReservableItem,
  requirements: ClusterRequirements | undefined,
): string[] {
  const text = haystack(item);
  const matched: string[] = [];
  if (text.includes('sriov')) {
    matched.push('sriov');
  }
  if (text.includes('gpu')) {
    matched.push('gpu');
  }
  if (text.includes('jumbo')) {
    matched.push('jumbo');
  }
  if (text.includes('vlan')) {
    matched.push('vlan');
  }
  if (text.includes('ipv6') || text.includes('dual')) {
    matched.push('ipv6');
  }
  if (requirements?.tags) {
    for (const tag of requirements.tags) {
      if (text.includes(tag.toLowerCase().replace(/[-_]/g, '')) && !matched.includes(tag.toLowerCase())) {
        matched.push(tag);
      }
    }
  }
  return matched;
}
