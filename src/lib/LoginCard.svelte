<script lang="ts">
	import type { Acceptance, ConsentText, Step } from './types';
	import type { ErrorKey } from './flow.svelte';

	/**
	 * The login card, as a view: what it shows is decided by its props, what the person does
	 * comes out as callbacks. It fetches nothing (design 03); LoginFlow wires it to the service.
	 */
	interface Props {
		step: Step;
		brand?: string;
		email?: string;
		busy?: boolean;
		error?: ErrorKey | null;
		retryAfter?: number | null;
		texts?: ConsentText[];
		/** Replace any of the words below (a host's language, or its voice). */
		labels?: Partial<Omit<Labels, 'errors'>> & { errors?: Partial<Labels['errors']> };
		onemail?: (email: string) => void;
		oncode?: (code: string) => void;
		onresend?: () => void;
		onback?: () => void;
		onaccept?: (accepted: Acceptance[]) => void;
		ondecline?: () => void;
	}

	const defaults = {
		emailTitle: 'Sign in',
		emailLabel: 'Email address',
		emailButton: 'Send me a code',
		emailHelp: 'We will send a six-digit code and a sign-in link. No password.',
		codeTitle: 'Check your email',
		codeLabel: 'Six-digit code',
		codeButton: 'Sign in',
		codeHelp: 'If this address may sign in, a code is on its way. It can take a minute, and it may be in the spam folder. The code works for ten minutes.',
		resend: 'Send a new code',
		back: 'Use another address',
		consentTitle: 'Before you continue',
		consentIntro: 'Please read and accept each text. Nothing is accepted for you.',
		consentAccept: 'I accept',
		consentButton: 'Accept and sign in',
		consentDecline: 'Decline',
		doneTitle: 'Signed in',
		busy: 'One moment…',
		errors: {
			bad_email: 'That does not look like an email address.',
			bad_code: 'That code is wrong or has expired. Check it, or ask for a new one.',
			rate_limited: 'Too many tries. Please wait before trying again.',
			network: 'Could not reach the sign-in service. Check your connection and try again.',
			forbidden: 'This page is not allowed to sign in here.',
			incomplete: 'Please accept every text to continue.',
			consent_expired: 'That sign-in timed out. Please start again.',
			link_invalid: 'That sign-in link is not valid any more. Ask for a new code.',
			link_other_device: 'Open that link on the device where you asked for the code, or type the code there.',
			generic: 'Something went wrong. Please try again.'
		} satisfies Record<ErrorKey, string>
	};
	type Labels = typeof defaults;

	let {
		step,
		brand = '',
		email = '',
		busy = false,
		error = null,
		retryAfter = null,
		texts = [],
		labels = {},
		onemail,
		oncode,
		onresend,
		onback,
		onaccept,
		ondecline
	}: Props = $props();

	const L = $derived({ ...defaults, ...labels, errors: { ...defaults.errors, ...(labels.errors ?? {}) } });
	const uid = $props.id();

	let emailValue = $state('');
	let codeValue = $state('');
	let checked: Record<string, boolean> = $state({});
	let emailInput: HTMLInputElement | undefined = $state();
	let codeInput: HTMLInputElement | undefined = $state();
	let heading: HTMLElement | undefined = $state();

	$effect(() => {
		emailValue = email;
	});

	// Focus follows the screen, so a keyboard or screen-reader user lands on what to do next.
	$effect(() => {
		if (step === 'email') emailInput?.focus();
		else if (step === 'code') {
			codeValue = '';
			codeInput?.focus();
		} else heading?.focus();
	});

	// A new set of texts starts with nothing ticked.
	$effect(() => {
		checked = Object.fromEntries(texts.map((t) => [t.id, false]));
	});

	const allChecked = $derived(texts.length > 0 && texts.every((t) => checked[t.id]));
	const message = $derived(
		error === null ? '' : error === 'rate_limited' && retryAfter !== null && retryAfter > 0
			? `${L.errors.rate_limited} (about ${Math.ceil(retryAfter / 60)} min)`
			: L.errors[error]
	);

	/** Digits only, at most six: a pasted "123 456" or "123-456" is the code. */
	function digits(v: string) {
		return v.replace(/\D/g, '').slice(0, 6);
	}
</script>

<section class="tiny-auth" aria-busy={busy} data-step={step}>
	{#if brand}<p class="brand">{brand}</p>{/if}

	{#if step === 'email'}
		<h2 tabindex="-1" bind:this={heading}>{L.emailTitle}</h2>
		<form
			onsubmit={(e) => {
				e.preventDefault();
				if (!busy) onemail?.(emailValue);
			}}
		>
			<label for="{uid}-email">{L.emailLabel}</label>
			<input
				id="{uid}-email"
				bind:this={emailInput}
				bind:value={emailValue}
				type="email"
				name="email"
				autocomplete="email"
				inputmode="email"
				autocapitalize="none"
				spellcheck="false"
				required
				aria-describedby="{uid}-help"
				aria-invalid={error === 'bad_email'}
			/>
			<p id="{uid}-help" class="help">{L.emailHelp}</p>
			<button type="submit" disabled={busy}>{busy ? L.busy : L.emailButton}</button>
		</form>
	{:else if step === 'code'}
		<h2 tabindex="-1" bind:this={heading}>{L.codeTitle}</h2>
		<p class="who">{email}</p>
		<form
			onsubmit={(e) => {
				e.preventDefault();
				if (!busy) oncode?.(codeValue);
			}}
		>
			<label for="{uid}-code">{L.codeLabel}</label>
			<input
				id="{uid}-code"
				bind:this={codeInput}
				value={codeValue}
				oninput={(e) => {
					// Not bind:value: the cleaning has to run on what was typed, not after it was stored.
					codeValue = digits(e.currentTarget.value);
					e.currentTarget.value = codeValue;
				}}
				type="text"
				name="code"
				autocomplete="one-time-code"
				inputmode="numeric"
				pattern="[0-9]*"
				maxlength="12"
				required
				aria-describedby="{uid}-help"
				aria-invalid={error === 'bad_code'}
			/>
			<p id="{uid}-help" class="help">{L.codeHelp}</p>
			<button type="submit" disabled={busy}>{busy ? L.busy : L.codeButton}</button>
		</form>
		<p class="alt">
			<button type="button" class="link" disabled={busy} onclick={() => onresend?.()}>{L.resend}</button>
			<button type="button" class="link" disabled={busy} onclick={() => onback?.()}>{L.back}</button>
		</p>
	{:else if step === 'consent'}
		<h2 tabindex="-1" bind:this={heading}>{L.consentTitle}</h2>
		<p class="help">{L.consentIntro}</p>
		<form
			onsubmit={(e) => {
				e.preventDefault();
				if (busy || !allChecked) return;
				onaccept?.(texts.map((t) => ({ id: t.id, version: t.version })));
			}}
		>
			{#each texts as t (t.id)}
				<fieldset>
					<legend>{t.title}</legend>
					<!-- A box that scrolls has to be reachable by keyboard, or its text cannot be read. -->
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<div class="text" tabindex="0" role="region" aria-label={t.title}>{t.text}</div>
					<label class="check">
						<input type="checkbox" bind:checked={checked[t.id]} />
						{L.consentAccept}: {t.title}
					</label>
				</fieldset>
			{/each}
			<button type="submit" disabled={busy || !allChecked}>{busy ? L.busy : L.consentButton}</button>
			<button type="button" class="link" disabled={busy} onclick={() => ondecline?.()}>{L.consentDecline}</button>
		</form>
	{:else}
		<h2 tabindex="-1" bind:this={heading}>{L.doneTitle}</h2>
	{/if}

	<!-- Always in the page, so a screen reader hears a message that appears later. -->
	<p class="error" role="alert" aria-live="assertive">{message}</p>
</section>

<style>
	.tiny-auth {
		--ta-fg: var(--text, #1b1b1b);
		--ta-bg: var(--surface, #fff);
		--ta-accent: var(--accent, #4b5fb0);
		--ta-error: var(--danger, #b3261e);
		max-width: 24rem;
		padding: 1.25rem;
		color: var(--ta-fg);
		background: var(--ta-bg);
		font: inherit;
	}
	form { display: grid; gap: 0.5rem; }
	input[type='email'], input[type='text'] { font: inherit; padding: 0.5rem; }
	input[inputmode='numeric'] { letter-spacing: 0.3em; font-size: 1.25rem; }
	.help { font-size: 0.875rem; opacity: 0.8; margin: 0; }
	.error { color: var(--ta-error); min-height: 1.25em; margin: 0.75rem 0 0; }
	.text { max-height: 9rem; overflow: auto; padding: 0.5rem; border: 1px solid currentColor; white-space: pre-wrap; }
	fieldset { border: 0; padding: 0; margin: 0 0 0.5rem; }
	button { font: inherit; padding: 0.5rem 0.75rem; }
	button.link { background: none; border: 0; color: var(--ta-accent); text-decoration: underline; cursor: pointer; padding: 0.25rem 0; margin-right: 1rem; }
	:focus-visible { outline: 2px solid var(--ta-accent); outline-offset: 2px; }
</style>
