import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { GlpiClient } from '../src/clients/glpi.js';
import type { AppConfig } from '../src/config.js';

const config: AppConfig = {
  glpiBaseUrl: 'https://glpi.example.internal/apirest.php',
  glpiUserToken: 'glpi-user-token-placeholder',
  jenkinsBaseUrl: 'https://jenkins.example.internal',
  jenkinsUser: 'jdoe',
  jenkinsApiToken: 'jenkins-api-token-placeholder',
};

describe('GlpiClient', () => {
  it('sets users_id from the session glpiID on create', async () => {
    const calls: Array<{ url: string; body?: string }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, body: typeof init?.body === 'string' ? init.body : undefined });
      if (url.includes('/initSession')) {
        return new Response(JSON.stringify({ session_token: 'sess', session: { glpiID: 106 } }), {
          status: 200,
        });
      }
      if (url.includes('/Reservation/') && init?.method === 'POST') {
        return new Response(JSON.stringify({ id: 6674 }), { status: 201 });
      }
      if (url.endsWith('/Reservation/6674')) {
        const posted = calls.find((call) => call.body?.includes('reservationitems_id'));
        const usersId = posted ? JSON.parse(posted.body!).input.users_id : 0;
        return new Response(
          JSON.stringify({
            id: 6674,
            reservationitems_id: 65,
            begin: '2026-08-18 20:00:00',
            end: '2026-08-18 23:59:00',
            comment: 'test',
            users_id: usersId,
          }),
          { status: 200 },
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    try {
      const client = new GlpiClient(config);
      const created = await client.createReservation({
        reservationItemId: 65,
        begin: '2026-08-18 20:00:00',
        end: '2026-08-18 23:59:00',
        comment: 'test',
      });
      expect(created.users_id).toBe(106);
      const createCall = calls.find((call) => call.body?.includes('reservationitems_id'));
      expect(JSON.parse(createCall!.body!).input.users_id).toBe(106);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('paginates using Content-Range instead of a truncated search', async () => {
    const ranges: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/initSession')) {
        return new Response(JSON.stringify({ session_token: 'sess', session: { glpiID: 106 } }), {
          status: 200,
        });
      }
      if (url.includes('/ReservationItem/65/Reservation/')) {
        ranges.push(url);
        if (url.includes('range=0-99')) {
          return new Response(JSON.stringify(Array.from({ length: 100 }, (_, i) => ({ id: i }))), {
            status: 200,
            headers: { 'Content-Range': 'Reservation 0-99/120' },
          });
        }
        return new Response(JSON.stringify(Array.from({ length: 20 }, (_, i) => ({ id: 100 + i }))), {
          status: 200,
          headers: { 'Content-Range': 'Reservation 100-119/120' },
        });
      }
      return new Response('[]', { status: 200 });
    }) as typeof fetch;

    try {
      const client = new GlpiClient(config);
      const reservations = await client.listReservations(65);
      expect(reservations).toHaveLength(120);
      expect(ranges.some((url) => url.includes('range=0-99'))).toBe(true);
      expect(ranges.some((url) => url.includes('range=100-199'))).toBe(true);
      expect(readFileSync(new URL('../src/clients/glpi.ts', import.meta.url), 'utf8')).not.toContain(
        'searchText',
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
