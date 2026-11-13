import { describe, expect, it } from 'vitest';
import { createAuthClient } from './client';

type Reply = { status: number; body?: unknown; headers?: Record<string, string>; raw?: string };

/** A fetch that records what it was asked and answers from a queue. */
function rig(...replies: (Reply | 'throw')[]) {
	const calls: { url: string; method: string; body: unknown; credentials: string | undefined }[] = [];
	const fetch = async (url: string | URL | Request, init?: RequestInit) => {
		calls.push({
			url: String(url),
			method: init?.method ?? 'GET',
			body: init?.body ? JSON.parse(String(init.body)) : undefined,
			credentials: init?.credentials
		});
		const r = replies.shift();
		if (r === undefined || r === 'throw') throw new TypeError('network down');
		return new Response(r.status === 204 ? null : (r.raw ?? JSON.stringify(r.body ?? {})), {
			status: r.status,
			headers: r.headers
		});
	};
	return { calls, client: createAuthClient({ baseUrl: 'https://auth.example.org//', fetch: fetch as typeof globalThis.fetch }) };
}

const texts = [{ id: 'terms', version: '2026-11', title: 'Terms', text: 'be nice' }];

describe('requests', () => {
	it('sends the address as JSON to the service, whatever slashes the base ends with', async () => {
		const { client, calls } = rig({ status: 200, body: { ok: true } });
		expect(await client.challenge('a@b.org')).toEqual({ kind: 'ok' });
		expect(calls).toEqual([
			{ url: 'https://auth.example.org/auth/challenge', method: 'POST', body: { email: 'a@b.org' }, credentials: 'same-origin' }
		]);
	});

	it('sends the code with the address', async () => {
		const { client, calls } = rig({ status: 200, body: { ok: true, new_user: true, expires: 'x' } });
		await client.verify('a@b.org', '123456');
		expect(calls[0].url).toBe('https://auth.example.org/auth/verify');
		expect(calls[0].body).toEqual({ email: 'a@b.org', code: '123456' });
	});

	it('sends consent with the ticket it was given, or without one (a link sign-in keeps it in a cookie)', async () => {
		const acc = [{ id: 'terms', version: '2026-11' }];
		const a = rig({ status: 200, body: { ok: true, new_user: false, expires: 'x' } }, { status: 200, body: { ok: true, new_user: false, expires: 'x' } });
		await a.client.accept('T', acc);
		await a.client.accept(undefined, acc);
		expect(a.calls[0].body).toEqual({ ticket: 'T', accept: acc });
		expect(a.calls[1].body).toEqual({ accept: acc });
		const d = rig({ status: 200, body: { ok: true } });
		await d.client.decline('T');
		expect(d.calls[0].body).toEqual({ ticket: 'T', decline: true });
	});

	it('uses the credentials mode it was given', async () => {
		const calls: (RequestCredentials | undefined)[] = [];
		const c = createAuthClient({ credentials: 'include', fetch: (async (_u: unknown, i?: RequestInit) => { calls.push(i?.credentials); return new Response('{"ok":true}'); }) as typeof fetch });
		await c.challenge('a@b.org');
		expect(calls).toEqual(['include']);
	});
});

describe('answers', () => {
	it.each([
		[401, { kind: 'invalid' }],
		[403, { kind: 'forbidden' }],
		[400, { kind: 'incomplete' }],
		[500, { kind: 'error', status: 500 }]
	])('status %i', async (status, want) => {
		const { client } = rig({ status, body: { error: 'x' } });
		expect(await client.verify('a@b.org', '123456')).toEqual(want);
	});

	it('reads Retry-After in seconds, and says null when it is missing or not a number', async () => {
		for (const [h, want] of [['600', 600], [undefined, null], ['soon', null], ['-5', null], ['', null]] as const) {
			const { client } = rig({ status: 429, headers: h === undefined ? {} : { 'Retry-After': h } });
			expect(await client.challenge('a@b.org')).toEqual({ kind: 'rate_limited', retryAfter: want });
		}
	});

	it('says network for no answer, and for an answer that is not the service', async () => {
		expect(await rig('throw').client.challenge('a@b.org')).toEqual({ kind: 'network' });
		expect(await rig({ status: 200, raw: '<html>a captive portal</html>' }).client.verify('a@b.org', '123456')).toEqual({ kind: 'network' });
		expect(await rig({ status: 200, body: { new_user: true } }).client.verify('a@b.org', '123456')).toEqual({ kind: 'network' });
	});

	it('does not call a 200 without the service\'s marker a success', async () => {
		const bad = [{ status: 200, raw: '<html>portal</html>' }, { status: 200, body: {} }, { status: 200, body: { ok: false } }];
		for (const r of bad) {
			expect(await rig(r).client.challenge('a@b.org')).toEqual({ kind: 'network' });
			expect(await rig(r).client.decline('T')).toEqual({ kind: 'network' });
			expect(await rig(r).client.accept('T', [])).toEqual({ kind: 'network' });
		}
	});

	it('does not sign in on an answer missing its session fields', async () => {
		for (const body of [{ ok: true }, { ok: true, new_user: true }, { ok: true, expires: 'x' }, { ok: true, new_user: 'yes', expires: 'x' }, { ok: true, new_user: true, expires: '' }]) {
			expect(await rig({ status: 200, body }).client.verify('a@b.org', '123456')).toEqual({ kind: 'network' });
			expect(await rig({ status: 200, body }).client.accept('T', [])).toEqual({ kind: 'network' });
		}
	});

	it('reads a signed-in answer', async () => {
		const { client } = rig({ status: 200, body: { ok: true, new_user: true, expires: '2026-12-12T00:00:00Z' } });
		expect(await client.verify('a@b.org', '123456')).toEqual({ kind: 'signed_in', newUser: true, expires: '2026-12-12T00:00:00Z' });
	});

	it('reads a consent request, with its ticket and texts', async () => {
		const { client } = rig({ status: 200, body: { ok: true, consent_required: true, consent: { ticket: 'T', expires_in: 600, texts } } });
		expect(await client.verify('a@b.org', '123456')).toEqual({ kind: 'consent', ticket: 'T', texts });
	});

	it('does not trust a consent request that is malformed (no ticket, no texts, a text without a field)', async () => {
		const bad = [
			{ consent: { texts } },
			{ consent: { ticket: 'T', texts: [] } },
			{ consent: { ticket: 'T', texts: [{ id: 'a', version: '1', title: 't' }] } },
			{ consent: { ticket: 'T', texts: 'terms' } },
			{}
		];
		for (const b of bad) {
			const { client } = rig({ status: 200, body: { ok: true, consent_required: true, ...b } });
			expect(await client.verify('a@b.org', '123456')).toEqual({ kind: 'network' });
		}
	});

	it('reads the texts a link sign-in is waiting on', async () => {
		const { client, calls } = rig({ status: 200, body: { texts } }, { status: 401, body: { error: 'no sign-in is waiting for consent' } });
		expect(await client.pendingConsent()).toEqual({ kind: 'consent', texts });
		expect(calls[0]).toMatchObject({ url: 'https://auth.example.org/auth/consent', method: 'GET' });
		expect(await client.pendingConsent()).toEqual({ kind: 'invalid' });
	});

	it('logout is ok on 204 and says what went wrong otherwise', async () => {
		expect(await rig({ status: 204 }).client.logout()).toEqual({ kind: 'ok' });
		expect(await rig({ status: 403 }).client.logout()).toEqual({ kind: 'forbidden' });
	});
});
