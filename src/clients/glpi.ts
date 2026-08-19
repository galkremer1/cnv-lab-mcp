import type { AppConfig } from '../config.js';
import { configSecrets } from '../config.js';
import { safeFetch } from '../http.js';
import { redactSecrets } from '../redact.js';
import type { ReservableItem } from '../matching.js';

export type GlpiReservation = {
  id: number;
  reservationitems_id: number;
  begin: string;
  end: string;
  comment: string;
  users_id: number;
};

export type GlpiSession = {
  sessionToken: string;
  glpiID: number;
};

function parseContentRangeTotal(header: string | null): number | undefined {
  if (!header) {
    return undefined;
  }
  const match = header.match(/\/(\d+)\s*$/);
  return match ? Number(match[1]) : undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export class GlpiClient {
  private session: GlpiSession | undefined;

  constructor(private readonly config: AppConfig) {}

  private secrets(): string[] {
    return configSecrets(this.config);
  }

  private baseHeaders(sessionToken?: string): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `user_token ${this.config.glpiUserToken}`,
    };
    if (this.config.glpiAppToken) {
      headers['App-Token'] = this.config.glpiAppToken;
    }
    if (sessionToken) {
      headers['Session-Token'] = sessionToken;
    }
    return headers;
  }

  private async request(
    path: string,
    init: RequestInit = {},
    sessionToken?: string,
  ): Promise<{ body: unknown; contentRange: string | null; status: number }> {
    const url = `${this.config.glpiBaseUrl}${path.startsWith('/') ? path : `/${path}`}`;
    const response = await safeFetch(
      url,
      {
        ...init,
        headers: {
          ...this.baseHeaders(sessionToken),
          ...(init.headers as Record<string, string> | undefined),
        },
      },
      this.secrets(),
    );
    const text = await response.text();
    const body = text ? (JSON.parse(text) as unknown) : null;
    if (!response.ok) {
      throw new Error(
        redactSecrets(
          `GLPI ${init.method ?? 'GET'} ${path} failed: HTTP ${response.status} ${text}`,
          this.secrets(),
        ),
      );
    }
    return { body, contentRange: response.headers.get('content-range'), status: response.status };
  }

  async initSession(): Promise<GlpiSession> {
    if (this.session) {
      return this.session;
    }
    const { body } = await this.request('/initSession?get_full_session=true');
    const record = asRecord(body);
    const sessionToken = String(record.session_token ?? '');
    if (!sessionToken) {
      throw new Error('GLPI initSession did not return a session_token');
    }
    const session = asRecord(record.session);
    const glpiID = Number(session.glpiID ?? record.glpiID ?? 0);
    if (!glpiID) {
      const full = await this.request('/getFullSession', {}, sessionToken);
      const nested = asRecord(asRecord(full.body).session);
      this.session = { sessionToken, glpiID: Number(nested.glpiID) };
    } else {
      this.session = { sessionToken, glpiID };
    }
    if (!this.session.glpiID) {
      throw new Error('GLPI session did not include glpiID; cannot attach reservations to the calling user');
    }
    return this.session;
  }

  async listAll<T>(path: string): Promise<T[]> {
    const { sessionToken } = await this.initSession();
    const pageSize = 100;
    let start = 0;
    const all: T[] = [];
    while (true) {
      const separator = path.includes('?') ? '&' : '?';
      const { body, contentRange } = await this.request(
        `${path}${separator}range=${start}-${start + pageSize - 1}`,
        {},
        sessionToken,
      );
      const items = Array.isArray(body) ? (body as T[]) : [];
      all.push(...items);
      const total = parseContentRangeTotal(contentRange);
      if (items.length < pageSize) {
        break;
      }
      if (total !== undefined && all.length >= total) {
        break;
      }
      start += pageSize;
    }
    return all;
  }

  async listReservableItems(itemtype = 'Peripheral', filter?: string): Promise<ReservableItem[]> {
    const reservationItems = await this.listAll<Record<string, unknown>>('/ReservationItem/');
    const assets = await this.listAll<Record<string, unknown>>(`/${itemtype}/`);
    const assetsById = new Map(
      assets.map((asset) => [Number(asset.id), asset] as const),
    );
    const items: ReservableItem[] = [];
    for (const reservationItem of reservationItems) {
      if (String(reservationItem.itemtype) !== itemtype) {
        continue;
      }
      const itemId = Number(reservationItem.items_id);
      const asset = assetsById.get(itemId);
      const name = String(asset?.name ?? asset?.completename ?? `${itemtype}-${itemId}`);
      const comment = String(
        reservationItem.comment ?? asset?.comment ?? asset?.notepad ?? '',
      );
      const item: ReservableItem = {
        reservationItemId: Number(reservationItem.id),
        itemId,
        itemtype,
        name,
        comment,
      };
      if (filter) {
        const haystack = `${item.name} ${item.comment}`.toLowerCase();
        if (!haystack.includes(filter.toLowerCase())) {
          continue;
        }
      }
      items.push(item);
    }
    return items;
  }

  async listReservations(reservationItemId: number): Promise<GlpiReservation[]> {
    const raw = await this.listAll<Record<string, unknown>>(
      `/ReservationItem/${reservationItemId}/Reservation/`,
    );
    return raw.map((row) => ({
      id: Number(row.id),
      reservationitems_id: Number(row.reservationitems_id ?? reservationItemId),
      begin: String(row.begin),
      end: String(row.end),
      comment: String(row.comment ?? ''),
      users_id: Number(row.users_id ?? 0),
    }));
  }

  async createReservation(input: {
    reservationItemId: number;
    begin: string;
    end: string;
    comment?: string;
  }): Promise<GlpiReservation> {
    const session = await this.initSession();
    const payload = {
      input: {
        reservationitems_id: input.reservationItemId,
        begin: input.begin,
        end: input.end,
        comment: input.comment ?? '',
        users_id: session.glpiID,
      },
    };
    const { body } = await this.request(
      '/Reservation/',
      { method: 'POST', body: JSON.stringify(payload) },
      session.sessionToken,
    );
    const created = asRecord(body);
    const id = Number(created.id ?? asRecord(created).id);
    if (!id) {
      throw new Error(`GLPI reservation create did not return an id: ${JSON.stringify(body)}`);
    }
    const fetched = await this.getReservation(id);
    if (fetched.users_id === 0) {
      return this.updateReservation(id, { users_id: session.glpiID });
    }
    return fetched;
  }

  async getReservation(id: number): Promise<GlpiReservation> {
    const { sessionToken } = await this.initSession();
    const { body } = await this.request(`/Reservation/${id}`, {}, sessionToken);
    const row = asRecord(body);
    return {
      id: Number(row.id),
      reservationitems_id: Number(row.reservationitems_id),
      begin: String(row.begin),
      end: String(row.end),
      comment: String(row.comment ?? ''),
      users_id: Number(row.users_id ?? 0),
    };
  }

  async updateReservation(
    id: number,
    patch: Partial<{ users_id: number; begin: string; end: string; comment: string }>,
  ): Promise<GlpiReservation> {
    const { sessionToken } = await this.initSession();
    await this.request(
      `/Reservation/${id}`,
      { method: 'PUT', body: JSON.stringify({ input: patch }) },
      sessionToken,
    );
    return this.getReservation(id);
  }

  async deleteReservation(id: number): Promise<void> {
    const { sessionToken } = await this.initSession();
    await this.request(
      `/Reservation/${id}`,
      { method: 'DELETE', body: JSON.stringify({ input: { id } }) },
      sessionToken,
    );
  }
}

export function toGlpiDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * Parse a GLPI datetime (`YYYY-MM-DD HH:mm:ss`), ISO-8601, or Date.
 * Returns null for empty/null/MySQL zero-dates instead of Invalid Date.
 */
export function parseGlpiDateTime(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (value == null) {
    return null;
  }
  const raw = String(value).trim();
  if (!raw || raw === 'null' || raw === 'undefined' || raw.startsWith('0000-00-00')) {
    return null;
  }
  const glpi = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)/);
  if (glpi) {
    const time = glpi[2].length === 5 ? `${glpi[2]}:00` : glpi[2];
    const parsed = new Date(`${glpi[1]}T${time}`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function reservationsToIntervals(
  reservations: GlpiReservation[],
): Array<{ start: Date; end: Date }> {
  return reservations.flatMap((reservation) => {
    const start = parseGlpiDateTime(reservation.begin);
    const end = parseGlpiDateTime(reservation.end);
    if (!start || !end || end.getTime() <= start.getTime()) {
      return [];
    }
    return [{ start, end }];
  });
}
