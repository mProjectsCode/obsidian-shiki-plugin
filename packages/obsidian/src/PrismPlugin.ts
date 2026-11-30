import type { hooks as PrismHooks } from 'prismjs';

export function registerShikiPrismFilter(hooks: Pick<typeof PrismHooks, 'add' | 'all'>): () => void {
	const hookName = 'before-all-elements-highlight';
	const filter: PrismHooks.HookCallback = env => {
		const elements = env.elements as Element[];
		env.elements = elements.filter(element => !element.matches('div.expressive-code pre code'));
	};
	hooks.add(hookName, filter);

	// Prism exposes the hook list but has no API to unregister a callback.
	return () => {
		const callbacks = hooks.all[hookName];
		if (!callbacks) {
			return;
		}
		const index = callbacks.indexOf(filter);
		if (index !== -1) {
			callbacks.splice(index, 1);
		}
	};
}
