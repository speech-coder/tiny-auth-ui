import { flushSync, mount, unmount, type ComponentProps } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LoginCard from './LoginCard.svelte';
import type { ConsentText, Step } from './types';

const texts: ConsentText[] = [
	{ id: 'terms', version: '2026-11', title: 'Terms of use', text: 'be nice' },
	{ id: 'privacy', version: '2026-10', title: 'Privacy notice', text: 'we keep little' }
];

let mounted: ReturnType<typeof mount>[] = [];
afterEach(() => { mounted.forEach((m) => unmount(m)); mounted = []; document.body.innerHTML = ''; });

/** Mounts the card with props that can change afterwards, as a host's state would. */
function show(initial: Record<string, unknown>) {
	const props = $state<Record<string, any>>({ step: 'email' as Step, ...initial }); // eslint-disable-line @typescript-eslint/no-explicit-any
	const target = document.body.appendChild(document.createElement('div'));
	mounted.push(mount(LoginCard, { target, props: props as unknown as ComponentProps<typeof LoginCard> }));
	flushSync();
	return { props, target };
}
const q = <T extends Element>(sel: string) => document.querySelector(sel) as T;
const type = (el: HTMLInputElement, v: string) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); flushSync(); };
const submit = (form: HTMLFormElement) => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); flushSync(); };

describe('email screen', () => {
	it('is an email field a phone or password manager recognises, and focused', () => {
		show({});
		const i = q<HTMLInputElement>('input[type=email]');
		expect(i.autocomplete).toBe('email');
		expect(i.inputMode).toBe('email');
		expect(i.required).toBe(true);
		expect(document.activeElement).toBe(i);
		expect(document.querySelector(`label[for="${i.id}"]`)?.textContent).toBe('Email address');
		expect(i.getAttribute('aria-describedby')).toBeTruthy();
	});

	it('hands the address to the host on submit, and not when busy', () => {
		const onemail = vi.fn();
		const { props } = show({ onemail });
		type(q('input[type=email]'), 'a@b.org');
		submit(q('form'));
		expect(onemail).toHaveBeenCalledExactlyOnceWith('a@b.org');
		props.busy = true; flushSync();
		submit(q('form'));
		expect(onemail).toHaveBeenCalledTimes(1);
		expect(q<HTMLButtonElement>('button[type=submit]').disabled).toBe(true);
		expect(q('section').getAttribute('aria-busy')).toBe('true');
	});

	it('shows the brand when there is one', () => {
		show({ brand: 'mxklab' });
		expect(q('.brand').textContent).toBe('mxklab');
	});
});

describe('code screen', () => {
	it('is a one-time-code numeric field, focused when the screen arrives', () => {
		const { props } = show({});
		props.step = 'code'; props.email = 'a@b.org'; flushSync();
		const i = q<HTMLInputElement>('input[name=code]');
		expect(i.autocomplete).toBe('one-time-code');
		expect(i.inputMode).toBe('numeric');
		expect(i.pattern).toBe('[0-9]*');
		expect(document.activeElement).toBe(i);
		expect(q('.who').textContent).toBe('a@b.org');
	});

	it('keeps only the digits of what is pasted or typed, at most six', () => {
		show({ step: 'code', email: 'a@b.org' });
		const i = q<HTMLInputElement>('input[name=code]');
		for (const [raw, want] of [['123 456', '123456'], ['123-456', '123456'], ['  98a7 6', '9876'], ['1234567890', '123456'], ['abc', '']]) {
			type(i, raw);
			expect(i.value).toBe(want);
		}
	});

	it('hands the code to the host, and offers resend and another address', () => {
		const oncode = vi.fn(), onresend = vi.fn(), onback = vi.fn();
		show({ step: 'code', email: 'a@b.org', oncode, onresend, onback });
		type(q('input[name=code]'), '123 456');
		submit(q('form'));
		expect(oncode).toHaveBeenCalledExactlyOnceWith('123456');
		const [resend, back] = [...document.querySelectorAll<HTMLButtonElement>('button.link')];
		resend.click(); back.click();
		expect(onresend).toHaveBeenCalledTimes(1);
		expect(onback).toHaveBeenCalledTimes(1);
	});

	it('says the address may not be allowed without saying it is not (the service answers alike)', () => {
		show({ step: 'code', email: 'a@b.org' });
		expect(q('.help').textContent).toMatch(/If this address may sign in/);
	});
});

describe('consent screen', () => {
	it('lists every text with its checkbox empty, and will not continue until all are ticked', () => {
		const onaccept = vi.fn();
		show({ step: 'consent', texts, onaccept });
		const boxes = [...document.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
		expect(boxes).toHaveLength(2);
		expect(boxes.every((b) => !b.checked)).toBe(true);
		const go = q<HTMLButtonElement>('button[type=submit]');
		expect(go.disabled).toBe(true);
		submit(q('form'));
		expect(onaccept).not.toHaveBeenCalled();
		boxes[0].click(); flushSync();
		expect(go.disabled).toBe(true);
		submit(q('form'));
		expect(onaccept).not.toHaveBeenCalled();
		boxes[1].click(); flushSync();
		expect(go.disabled).toBe(false);
	});

	it('reports the id and version of each text shown, as accepted', () => {
		const onaccept = vi.fn();
		show({ step: 'consent', texts, onaccept });
		document.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach((b) => b.click());
		flushSync();
		submit(q('form'));
		expect(onaccept).toHaveBeenCalledExactlyOnceWith([
			{ id: 'terms', version: '2026-11' },
			{ id: 'privacy', version: '2026-10' }
		]);
	});

	it('starts unticked again when new texts arrive', () => {
		const { props } = show({ step: 'consent', texts });
		document.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach((b) => b.click());
		flushSync();
		props.texts = [{ ...texts[0], version: '2027-01' }]; flushSync();
		expect(q<HTMLInputElement>('input[type=checkbox]').checked).toBe(false);
		expect(q<HTMLButtonElement>('button[type=submit]').disabled).toBe(true);
	});

	it('shows each text in a region a keyboard can reach, and can be declined', () => {
		const ondecline = vi.fn();
		show({ step: 'consent', texts, ondecline });
		const r = q<HTMLElement>('.text');
		expect(r.tabIndex).toBe(0);
		expect(r.textContent).toBe('be nice');
		expect(r.getAttribute('aria-label')).toBe('Terms of use');
		q<HTMLButtonElement>('button.link').click();
		expect(ondecline).toHaveBeenCalledTimes(1);
	});

	it('puts the text on the page as text, not as markup', () => {
		show({ step: 'consent', texts: [{ id: 'x', version: '1', title: 'T', text: '<img src=x onerror=alert(1)><b>hi</b>' }] });
		expect(document.querySelector('.text img')).toBeNull();
		expect(q('.text').textContent).toBe('<img src=x onerror=alert(1)><b>hi</b>');
	});
});

describe('errors and words', () => {
	it('keeps one alert region in the page, empty until there is something to say', () => {
		const { props } = show({});
		const a = q('[role=alert]');
		expect(a.textContent).toBe('');
		expect(a.getAttribute('aria-live')).toBe('assertive');
		props.error = 'bad_code'; flushSync();
		expect(q('[role=alert]')).toBe(a); // the same element, so a screen reader hears the change
		expect(a.textContent).toMatch(/wrong or has expired/);
	});

	it('marks the field that is wrong', () => {
		const { props } = show({ error: 'bad_email' });
		expect(q('input[type=email]').getAttribute('aria-invalid')).toBe('true');
		props.error = null; flushSync();
		expect(q('input[type=email]').getAttribute('aria-invalid')).toBe('false');
	});

	it('says how long to wait when the service said, in minutes rounded up', () => {
		show({ error: 'rate_limited', retryAfter: 600 });
		expect(q('[role=alert]').textContent).toMatch(/about 10 min/);
	});

	it('has words for every kind of error', () => {
		const keys = ['bad_email', 'bad_code', 'rate_limited', 'network', 'forbidden', 'incomplete', 'consent_expired', 'link_invalid', 'link_other_device', 'generic'] as const;
		for (const k of keys) {
			document.body.innerHTML = '';
			show({ error: k });
			expect(q('[role=alert]').textContent!.length, k).toBeGreaterThan(10);
		}
	});

	it('uses a host\'s own words, and keeps ours for what it did not replace', () => {
		show({ labels: { emailTitle: 'Accedi', errors: { network: 'Nessuna rete.' } }, error: 'network' });
		expect(q('h2').textContent).toBe('Accedi');
		expect(q('[role=alert]').textContent).toBe('Nessuna rete.');
		document.body.innerHTML = '';
		show({ labels: { errors: { network: 'Nessuna rete.' } }, error: 'generic' });
		expect(q('[role=alert]').textContent).toMatch(/Something went wrong/);
	});
});

describe('moving between screens', () => {
	it('puts focus on the new screen\'s heading when there is no field to type in', () => {
		const { props } = show({ step: 'consent', texts });
		expect(document.activeElement).toBe(q('h2'));
		props.step = 'done'; flushSync();
		expect(document.activeElement).toBe(q('h2'));
	});

	it('empties the code field when the code screen comes back', () => {
		const { props } = show({ step: 'code', email: 'a@b.org' });
		type(q('input[name=code]'), '123456');
		props.step = 'email'; flushSync();
		props.step = 'code'; flushSync();
		expect(q<HTMLInputElement>('input[name=code]').value).toBe('');
	});
});
