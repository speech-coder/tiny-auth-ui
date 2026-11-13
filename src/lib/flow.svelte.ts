import type { AuthClient } from './client';
import type { Acceptance, ConsentText, Step } from './types';

/** Why the card is showing an error. The card turns these into words (and a host can translate). */
export type ErrorKey =
	| 'bad_email'
	| 'bad_code'
	| 'rate_limited'
	| 'network'
	| 'forbidden'
	| 'incomplete'
	| 'consent_expired'
	| 'link_invalid'
	| 'link_other_device'
	| 'generic';

export interface FlowState {
	step: Step;
	email: string;
	busy: boolean;
	error: ErrorKey | null;
	/** Seconds the service asked us to wait, when it said. */
	retryAfter: number | null;
	texts: ConsentText[];
}

const emailLooksRight = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

/**
 * The sign-in as a state machine, without any markup: email, code, consent, done. The card
 * shows it; a test or another UI can drive it.
 */
export function createFlow(client: AuthClient, hooks: { onsignedin?: (r: { newUser: boolean }) => void } = {}) {
	const state: FlowState = $state({ step: 'email', email: '', busy: false, error: null, retryAfter: null, texts: [] });
	let ticket: string | undefined; // kept out of the state: nothing renders it
	let turn = 0; // a call that finishes after the person went back is ignored

	function fail(kind: string, retryAfter: number | null = null) {
		state.error =
			kind === 'invalid' ? 'bad_code'
			: kind === 'rate_limited' ? 'rate_limited'
			: kind === 'network' ? 'network'
			: kind === 'forbidden' ? 'forbidden'
			: kind === 'incomplete' ? 'incomplete'
			: 'generic';
		state.retryAfter = kind === 'rate_limited' ? retryAfter : null;
	}

	function arrived(r: Awaited<ReturnType<AuthClient['verify']>>) {
		if (r.kind === 'signed_in') {
			state.step = 'done';
			state.error = null;
			hooks.onsignedin?.({ newUser: r.newUser });
		} else if (r.kind === 'consent') {
			ticket = r.ticket;
			state.texts = r.texts;
			state.step = 'consent';
			state.error = null;
		} else {
			fail(r.kind, r.kind === 'rate_limited' ? r.retryAfter : null);
		}
	}

	async function run<T>(fn: () => Promise<T>, then: (r: T, mine: boolean) => void) {
		if (state.busy) return;
		const my = ++turn;
		state.busy = true;
		state.error = null;
		try {
			then(await fn(), my === turn);
		} finally {
			if (my === turn) state.busy = false;
		}
	}

	return {
		state,

		async submitEmail(raw: string) {
			const email = raw.trim();
			if (!emailLooksRight(email)) {
				state.error = 'bad_email';
				return;
			}
			if (state.busy) return; // a request is in flight: it keeps the address it was sent with
			state.email = email;
			await run(
				() => client.challenge(email),
				(r, mine) => {
					if (!mine) return;
					if (r.kind === 'ok') state.step = 'code';
					else fail(r.kind, r.kind === 'rate_limited' ? r.retryAfter : null);
				}
			);
		},

		async submitCode(raw: string) {
			const code = raw.replace(/\D/g, '');
			if (code.length !== 6) {
				state.error = 'bad_code';
				return;
			}
			await run(
				() => client.verify(state.email, code),
				(r, mine) => mine && arrived(r)
			);
		},

		/** Ask for a new code for the same address; stays on the code screen. */
		async resend() {
			await run(
				() => client.challenge(state.email),
				(r, mine) => {
					if (mine && r.kind !== 'ok') fail(r.kind, r.kind === 'rate_limited' ? r.retryAfter : null);
				}
			);
		},

		back() {
			turn++; // whatever is in flight no longer matters
			state.busy = false;
			state.error = null;
			state.retryAfter = null;
			if (state.step === 'code') state.step = 'email';
		},

		async accept(accepted: Acceptance[]) {
			await run(
				() => client.accept(ticket, accepted),
				(r, mine) => {
					if (!mine) return;
					if (r.kind === 'invalid') {
						// the ticket ran out (10 minutes) or was used: start again
						ticket = undefined;
						state.texts = [];
						state.step = 'email';
						state.error = 'consent_expired';
					} else arrived(r);
				}
			);
		},

		async decline() {
			await run(
				() => client.decline(ticket),
				(r, mine) => {
					if (!mine) return;
					if (r.kind === 'ok') {
						ticket = undefined;
						state.texts = [];
						state.step = 'email';
						state.email = '';
						state.error = null;
					} else if (r.kind === 'invalid') {
						// no sign-in is waiting any more: the same restart as accepting too late
						ticket = undefined;
						state.texts = [];
						state.step = 'email';
						state.error = 'consent_expired';
					} else fail(r.kind, r.kind === 'rate_limited' ? r.retryAfter : null);
				}
			);
		},

		/**
		 * The page a sign-in link sends the browser to carries ?consent=1 (the texts are waiting,
		 * their ticket in a cookie), or ?link=invalid or ?link=other_device.
		 */
		async fromLink(search: string) {
			const q = new URLSearchParams(search);
			if (q.get('link') === 'invalid') state.error = 'link_invalid';
			else if (q.get('link') === 'other_device') state.error = 'link_other_device';
			else if (q.get('consent') === '1') {
				await run(
					() => client.pendingConsent(),
					(r, mine) => {
						if (!mine) return;
						if (r.kind === 'consent') {
							ticket = undefined; // the cookie carries it
							state.texts = r.texts;
							state.step = 'consent';
						} else if (r.kind === 'invalid') state.error = 'consent_expired';
						else fail(r.kind, r.kind === 'rate_limited' ? r.retryAfter : null);
					}
				);
			}
		}
	};
}

export type Flow = ReturnType<typeof createFlow>;
