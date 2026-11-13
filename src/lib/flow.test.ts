import { describe, expect, it } from 'vitest';
import type { AuthClient, Outcome, VerifyOutcome } from './client';
import { createFlow } from './flow.svelte';

const texts = [{ id: 'terms', version: '2026-11', title: 'Terms', text: 'be nice' }];

/** A client whose answers a test sets, and which records what it was asked. */
function fake() {
	const asked: string[] = [];
	const next = {
		challenge: { kind: 'ok' } as Outcome,
		verify: { kind: 'signed_in', newUser: false, expires: '' } as VerifyOutcome,
		accept: { kind: 'signed_in', newUser: true, expires: '' } as VerifyOutcome,
		decline: { kind: 'ok' } as Outcome,
		pending: { kind: 'consent', texts } as Awaited<ReturnType<AuthClient['pendingConsent']>>
	};
	let gate: Promise<void> | null = null;
	const wait = async () => { if (gate) await gate; };
	const client: AuthClient = {
		async challenge(e) { asked.push(`challenge ${e}`); await wait(); return next.challenge; },
		async verify(e, c) { asked.push(`verify ${e} ${c}`); await wait(); return next.verify; },
		async pendingConsent() { asked.push('pending'); await wait(); return next.pending; },
		async accept(t, a) { asked.push(`accept ${t ?? '-'} ${a.map((x) => x.id + '@' + x.version).join(',')}`); await wait(); return next.accept; },
		async decline(t) { asked.push(`decline ${t ?? '-'}`); await wait(); return next.decline; },
		async logout() { return { kind: 'ok' }; }
	};
	return {
		client, asked, next,
		hold() { let release!: () => void; gate = new Promise<void>((r) => (release = r)); return () => { gate = null; release(); }; }
	};
}

describe('email', () => {
	it('does not ask the service about something that is not an address', async () => {
		const f = fake(); const flow = createFlow(f.client);
		for (const bad of ['', 'nobody', 'a@b', '@b.org', 'a b@c.org']) await flow.submitEmail(bad);
		expect(f.asked).toEqual([]);
		expect(flow.state).toMatchObject({ step: 'email', error: 'bad_email' });
	});

	it('trims the address, asks for a code and moves to the code screen', async () => {
		const f = fake(); const flow = createFlow(f.client);
		await flow.submitEmail('  a@b.org ');
		expect(f.asked).toEqual(['challenge a@b.org']);
		expect(flow.state).toMatchObject({ step: 'code', email: 'a@b.org', error: null, busy: false });
	});

	it('stays on the email screen, with the reason, when the code could not be asked for', async () => {
		const f = fake(); const flow = createFlow(f.client);
		f.next.challenge = { kind: 'rate_limited', retryAfter: 600 };
		await flow.submitEmail('a@b.org');
		expect(flow.state).toMatchObject({ step: 'email', error: 'rate_limited', retryAfter: 600 });
		f.next.challenge = { kind: 'network' };
		await flow.submitEmail('a@b.org');
		expect(flow.state).toMatchObject({ step: 'email', error: 'network', retryAfter: null });
	});
});

describe('code', () => {
	async function atCode(f = fake()) { const flow = createFlow(f.client, {}); await flow.submitEmail('a@b.org'); return { f, flow }; }

	it('takes a pasted code with spaces or dashes as its six digits', async () => {
		const { f, flow } = await atCode();
		await flow.submitCode('123 456'); await flow.submitCode('123-456');
		expect(f.asked.filter((a) => a.startsWith('verify'))).toEqual(['verify a@b.org 123456', 'verify a@b.org 123456']);
		expect(flow.state.step).toBe('done');
	});

	it('does not ask the service about a code that is not six digits', async () => {
		const { f, flow } = await atCode();
		for (const bad of ['', '12345', '1234567', 'abcdef']) await flow.submitCode(bad);
		expect(f.asked).toEqual(['challenge a@b.org']);
		expect(flow.state).toMatchObject({ step: 'code', error: 'bad_code' });
	});

	it('stays on the code screen after a wrong code, and a good one then signs in and says whether the person is new', async () => {
		const f = fake(); let got: boolean | undefined;
		const flow = createFlow(f.client, { onsignedin: (r) => (got = r.newUser) });
		await flow.submitEmail('a@b.org');
		f.next.verify = { kind: 'invalid' };
		await flow.submitCode('000000');
		expect(flow.state).toMatchObject({ step: 'code', error: 'bad_code' });
		f.next.verify = { kind: 'signed_in', newUser: true, expires: '' };
		await flow.submitCode('123456');
		expect(flow.state).toMatchObject({ step: 'done', error: null });
		expect(got).toBe(true);
	});

	it('resend asks again for the same address and stays where it is', async () => {
		const { f, flow } = await atCode();
		await flow.resend();
		expect(f.asked).toEqual(['challenge a@b.org', 'challenge a@b.org']);
		expect(flow.state.step).toBe('code');
		f.next.challenge = { kind: 'rate_limited', retryAfter: null };
		await flow.resend();
		expect(flow.state).toMatchObject({ step: 'code', error: 'rate_limited' });
	});

	it('back returns to the email screen without the old error', async () => {
		const { flow } = await atCode();
		await flow.submitCode('12');
		flow.back();
		expect(flow.state).toMatchObject({ step: 'email', error: null });
	});

	it('ignores the answer of a call the person went back from', async () => {
		const { f, flow } = await atCode();
		const release = f.hold();
		const pending = flow.submitCode('123456');
		flow.back();
		release(); await pending;
		expect(flow.state.step).toBe('email'); // not "done"
	});

	it('does not send a second request while one is in flight', async () => {
		const f = fake(); const flow = createFlow(f.client);
		const release = f.hold();
		const a = flow.submitEmail('a@b.org'); const b = flow.submitEmail('a@b.org');
		expect(flow.state.busy).toBe(true);
		release(); await Promise.all([a, b]);
		expect(f.asked).toEqual(['challenge a@b.org']);
		expect(flow.state.busy).toBe(false);
	});

	it('keeps the address a request in flight was sent with, even if another is typed meanwhile', async () => {
		const f = fake(); const flow = createFlow(f.client);
		const release = f.hold();
		const a = flow.submitEmail('first@b.org'); const b = flow.submitEmail('second@b.org');
		release(); await Promise.all([a, b]);
		expect(flow.state).toMatchObject({ step: 'code', email: 'first@b.org' });
		await flow.submitCode('123456');
		expect(f.asked.at(-1)).toBe('verify first@b.org 123456');
	});
});

describe('consent', () => {
	async function atConsent(f = fake()) {
		f.next.verify = { kind: 'consent', ticket: 'TICKET', texts };
		const flow = createFlow(f.client, {});
		await flow.submitEmail('a@b.org'); await flow.submitCode('123456');
		return { f, flow };
	}

	it('shows the texts after the code, and is not signed in yet', async () => {
		let signed = false;
		const f = fake(); f.next.verify = { kind: 'consent', ticket: 'T', texts };
		const flow = createFlow(f.client, { onsignedin: () => (signed = true) });
		await flow.submitEmail('a@b.org'); await flow.submitCode('123456');
		expect(flow.state).toMatchObject({ step: 'consent', texts });
		expect(signed).toBe(false);
	});

	it('sends the ticket with what was accepted, then signs in', async () => {
		const { f, flow } = await atConsent();
		await flow.accept([{ id: 'terms', version: '2026-11' }]);
		expect(f.asked.at(-1)).toBe('accept TICKET terms@2026-11');
		expect(flow.state.step).toBe('done');
	});

	it('goes back to the start, with the reason, when the ticket ran out', async () => {
		const { f, flow } = await atConsent();
		f.next.accept = { kind: 'invalid' };
		await flow.accept([{ id: 'terms', version: '2026-11' }]);
		expect(flow.state).toMatchObject({ step: 'email', error: 'consent_expired', texts: [] });
	});

	it('stays on the texts when the service says one was missed', async () => {
		const { f, flow } = await atConsent();
		f.next.accept = { kind: 'incomplete' };
		await flow.accept([]);
		expect(flow.state).toMatchObject({ step: 'consent', error: 'incomplete' });
	});

	it('declining ends the sign-in and forgets the address and the texts', async () => {
		const { f, flow } = await atConsent();
		await flow.decline();
		expect(f.asked.at(-1)).toBe('decline TICKET');
		expect(flow.state).toMatchObject({ step: 'email', email: '', texts: [], error: null });
	});
	it('declining after the ticket ran out restarts with the expired reason, not a code error', async () => {
		const { f, flow } = await atConsent();
		f.next.decline = { kind: 'invalid' };
		await flow.decline();
		expect(flow.state).toMatchObject({ step: 'email', error: 'consent_expired', texts: [] });
	});
});

describe('arriving from a sign-in link', () => {
	it('asks for the waiting texts (no ticket: it is in a cookie) and then accepts without one', async () => {
		const f = fake(); const flow = createFlow(f.client);
		await flow.fromLink('?consent=1');
		expect(f.asked).toEqual(['pending']);
		expect(flow.state).toMatchObject({ step: 'consent', texts });
		await flow.accept([{ id: 'terms', version: '2026-11' }]);
		expect(f.asked.at(-1)).toBe('accept - terms@2026-11');
	});

	it('says so when nothing is waiting any more', async () => {
		const f = fake(); f.next.pending = { kind: 'invalid' };
		const flow = createFlow(f.client);
		await flow.fromLink('?consent=1');
		expect(flow.state).toMatchObject({ step: 'email', error: 'consent_expired' });
	});

	it('explains a link that is no good, or was opened on the wrong device, and asks nothing', async () => {
		for (const [q, want] of [['?link=invalid', 'link_invalid'], ['?link=other_device', 'link_other_device']] as const) {
			const f = fake(); const flow = createFlow(f.client);
			await flow.fromLink(q);
			expect(flow.state).toMatchObject({ step: 'email', error: want });
			expect(f.asked).toEqual([]);
		}
	});

	it('does nothing for an ordinary visit', async () => {
		const f = fake(); const flow = createFlow(f.client);
		await flow.fromLink('?x=1'); await flow.fromLink('');
		expect(f.asked).toEqual([]);
		expect(flow.state).toMatchObject({ step: 'email', error: null });
	});
});
