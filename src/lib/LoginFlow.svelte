<script lang="ts">
	import { onMount, type ComponentProps } from 'svelte';
	import { createAuthClient, type AuthClient, type ClientOptions } from './client';
	import { createFlow } from './flow.svelte';
	import LoginCard from './LoginCard.svelte';

	/** The card wired to a tiny-auth-ws: give it the service's address and say what happens next. */
	interface Props extends ClientOptions {
		brand?: string;
		client?: AuthClient;
		/** The page's query string, to pick up a sign-in link's result. Default: this page's. */
		search?: string;
		onsignedin?: (r: { newUser: boolean }) => void;
		labels?: ComponentProps<typeof LoginCard>["labels"];
	}
	let { brand = '', client, search, onsignedin, labels, ...clientOptions }: Props = $props();

	// Made once: a different client or hook later does not rebuild a sign-in in progress.
	// svelte-ignore state_referenced_locally
	const flow = createFlow(client ?? createAuthClient(clientOptions), { onsignedin });
	const s = flow.state;

	onMount(() => {
		void flow.fromLink(search ?? globalThis.location?.search ?? '');
	});
</script>

<LoginCard
	step={s.step}
	{brand}
	email={s.email}
	busy={s.busy}
	error={s.error}
	retryAfter={s.retryAfter}
	texts={s.texts}
	{labels}
	onemail={(e) => flow.submitEmail(e)}
	oncode={(c) => flow.submitCode(c)}
	onresend={() => flow.resend()}
	onback={() => flow.back()}
	onaccept={(a) => flow.accept(a)}
	ondecline={() => flow.decline()}
/>
