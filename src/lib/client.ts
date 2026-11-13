import type { Acceptance, ConsentText } from './types';

/**
 * What a call to tiny-auth-ws came to. Never a thrown error for an answer the service can
 * give: the card has to say something different for each.
 */
export type Outcome =
	| { kind: 'ok' }
	| { kind: 'invalid' } // a wrong or expired code, or no sign-in waiting
	| { kind: 'incomplete' } // consent: not every text, at its version
	| { kind: 'rate_limited'; retryAfter: number | null } // seconds
	| { kind: 'forbidden' } // the origin is not allowed
	| { kind: 'network' } // no answer, or one that is not ours
	| { kind: 'error'; status: number };

export type VerifyOutcome =
	| { kind: 'signed_in'; newUser: boolean; expires: string }
	| { kind: 'consent'; ticket: string; texts: ConsentText[] }
	| Exclude<Outcome, { kind: 'ok' }>;

export interface ClientOptions {
	/** Where tiny-auth-ws is reached, no trailing slash needed. '' is this origin. */
	baseUrl?: string;
	/** Send cookies to another origin (only if the service allows it). */
	credentials?: RequestCredentials;
	/** For tests, or a host with its own fetch. */
	fetch?: typeof fetch;
}

export interface AuthClient {
	challenge(email: string): Promise<Outcome>;
	verify(email: string, code: string): Promise<VerifyOutcome>;
	/** The texts a link sign-in is waiting on (its ticket is in a cookie the page cannot read). */
	pendingConsent(): Promise<
		{ kind: 'consent'; texts: ConsentText[] } | Exclude<Outcome, { kind: 'ok' }>
	>;
	accept(ticket: string | undefined, accepted: Acceptance[]): Promise<VerifyOutcome>;
	decline(ticket: string | undefined): Promise<Outcome>;
	logout(): Promise<Outcome>;
}

function failure(status: number, retry: string | null): Exclude<Outcome, { kind: 'ok' }> {
	switch (status) {
		case 400:
			return { kind: 'incomplete' };
		case 401:
			return { kind: 'invalid' };
		case 403:
			return { kind: 'forbidden' };
		case 429: {
			const n = retry === null || retry.trim() === '' ? NaN : Number(retry);
			return { kind: 'rate_limited', retryAfter: Number.isFinite(n) && n >= 0 ? n : null };
		}
		default:
			return { kind: 'error', status };
	}
}

export function createAuthClient(opts: ClientOptions = {}): AuthClient {
	const base = (opts.baseUrl ?? '').replace(/\/+$/, '');
	const doFetch = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
	const credentials = opts.credentials ?? 'same-origin';

	async function call(
		method: string,
		path: string,
		body?: unknown
	): Promise<{ status: number; retry: string | null; json: unknown } | null> {
		try {
			const res = await doFetch(base + path, {
				method,
				credentials,
				headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
				body: body === undefined ? undefined : JSON.stringify(body)
			});
			let json: unknown = null;
			try {
				json = await res.json();
			} catch {
				json = null; // 204, or not JSON
			}
			return { status: res.status, retry: res.headers.get('Retry-After'), json };
		} catch {
			return null;
		}
	}

	const obj = (v: unknown): Record<string, unknown> | null =>
		typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

	function texts(v: unknown): ConsentText[] | null {
		if (!Array.isArray(v)) return null;
		const out: ConsentText[] = [];
		for (const t of v) {
			const o = obj(t);
			if (!o || [o.id, o.version, o.title, o.text].some((x) => typeof x !== 'string')) return null;
			out.push({ id: o.id as string, version: o.version as string, title: o.title as string, text: o.text as string });
		}
		return out;
	}

	function session(r: { status: number; retry: string | null; json: unknown } | null): VerifyOutcome {
		if (!r) return { kind: 'network' };
		if (r.status !== 200) return failure(r.status, r.retry);
		const j = obj(r.json);
		if (!j || j.ok !== true) return { kind: 'network' };
		if (j.consent_required === true) {
			const c = obj(j.consent);
			const t = c ? texts(c.texts) : null;
			if (!c || typeof c.ticket !== 'string' || !t || t.length === 0) return { kind: 'network' };
			return { kind: 'consent', ticket: c.ticket, texts: t };
		}
		if (typeof j.new_user !== 'boolean' || typeof j.expires !== 'string' || j.expires === '') return { kind: 'network' };
		return { kind: 'signed_in', newUser: j.new_user, expires: j.expires };
	}

	function plain(r: { status: number; retry: string | null; json: unknown } | null, okStatus = 200): Outcome {
		if (!r) return { kind: 'network' };
		if (r.status !== okStatus) return failure(r.status, r.retry);
		// a 200 must say so: a captive portal's page, or JSON that is not ours, is not an answer
		if (okStatus === 200 && obj(r.json)?.ok !== true) return { kind: 'network' };
		return { kind: 'ok' };
	}

	return {
		async challenge(email) {
			return plain(await call('POST', '/auth/challenge', { email }));
		},
		async verify(email, code) {
			return session(await call('POST', '/auth/verify', { email, code }));
		},
		async pendingConsent() {
			const r = await call('GET', '/auth/consent');
			if (!r) return { kind: 'network' };
			if (r.status !== 200) return failure(r.status, r.retry);
			const t = texts(obj(r.json)?.texts);
			return t && t.length > 0 ? { kind: 'consent', texts: t } : { kind: 'network' };
		},
		async accept(ticket, accepted) {
			return session(await call('POST', '/auth/consent', { ...(ticket ? { ticket } : {}), accept: accepted }));
		},
		async decline(ticket) {
			return plain(await call('POST', '/auth/consent', { ...(ticket ? { ticket } : {}), decline: true }));
		},
		async logout() {
			return plain(await call('POST', '/auth/logout'), 204);
		}
	};
}
