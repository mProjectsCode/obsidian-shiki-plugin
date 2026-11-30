import { beforeEach, expect, mock, spyOn, test } from 'bun:test';
import type { App, Command, MarkdownPostProcessor, MarkdownPostProcessorContext, PluginManifest, WorkspaceLeaf } from 'obsidian';
import type { hooks as PrismHooks } from 'prismjs';

type CodeBlockHandler = (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => Promise<unknown> | void;

const registeredProcessors = new Map<MarkdownPostProcessor, string>();
const processorLanguages = new WeakMap<MarkdownPostProcessor, string>();
const processorHandlers = new WeakMap<MarkdownPostProcessor, CodeBlockHandler>();
const livePreviewHandlers = new Map<string, CodeBlockHandler>();
const loadPrism = mock(async (): Promise<unknown> => ({}));
const previewRenderer = {
	createCodeBlockPostProcessor: (language: string, handler: CodeBlockHandler): MarkdownPostProcessor => {
		const processor: MarkdownPostProcessor = () => {};
		processorLanguages.set(processor, language);
		processorHandlers.set(processor, handler);
		return processor;
	},
	registerPostProcessor: (processor: MarkdownPostProcessor, sortOrder?: number) => {
		processor.sortOrder = sortOrder;
		registeredProcessors.set(processor, processorLanguages.get(processor)!);
	},
	unregisterPostProcessor: (processor: MarkdownPostProcessor) => {
		registeredProcessors.delete(processor);
	},
	registerCodeBlockPostProcessor: (language: string, handler: CodeBlockHandler) => {
		if (livePreviewHandlers.has(language)) {
			throw new Error(`Code block postprocessor for language ${language} is already registered`);
		}
		livePreviewHandlers.set(language, handler);
	},
	unregisterCodeBlockPostProcessor: (language: string) => {
		livePreviewHandlers.delete(language);
	},
};

beforeEach(() => {
	registeredProcessors.clear();
	livePreviewHandlers.clear();
});

void mock.module('obsidian', () => ({
	Plugin: class {
		app: App;
		private callbacks: (() => void)[] = [];
		constructor(app: App) {
			this.app = app;
		}
		register(callback: () => void): void {
			this.callbacks.push(callback);
		}
		unload(): void {
			while (this.callbacks.length > 0) {
				this.callbacks.pop()!();
			}
			this.onunload();
		}
		onunload(): void {}
		registerMarkdownCodeBlockProcessor(language: string, handler: CodeBlockHandler, sortOrder?: number): MarkdownPostProcessor {
			const processor = previewRenderer.createCodeBlockPostProcessor(language, handler);
			previewRenderer.registerPostProcessor(processor, sortOrder);
			previewRenderer.registerCodeBlockPostProcessor(language, handler);
			this.app.workspace.trigger('post-processor-change');
			this.register(() => {
				previewRenderer.unregisterCodeBlockPostProcessor(language);
				previewRenderer.unregisterPostProcessor(processor);
				this.app.workspace.trigger('post-processor-change');
			});
			return processor;
		}
		async saveData(): Promise<void> {}
	},
	PluginSettingTab: class {
		plugin: { settings: Record<string, unknown>; saveData: (data: unknown) => Promise<void> };
		constructor(_app: unknown, plugin: { settings: Record<string, unknown>; saveData: (data: unknown) => Promise<void> }) {
			this.plugin = plugin;
		}
		async setControlValue(key: string, value: unknown): Promise<void> {
			this.plugin.settings[key] = value;
			await this.plugin.saveData(this.plugin.settings);
		}
		update(): void {}
	},
	FuzzySuggestModal: class {},
	MarkdownRenderChild: class {},
	MarkdownView: class {
		previewMode = { rerender: mock(() => {}) };
	},
	MarkdownPreviewRenderer: previewRenderer,
	Platform: { isDesktopApp: false },
	Notice: class {},
	TFile: class {},
	editorLivePreviewField: {},
	loadPrism,
	normalizePath: (path: string) => path,
	debounce: (callback: () => void, timeout: number, resetTimer: boolean) => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const run = (): void => {
			if (timer && !resetTimer) {
				return;
			}
			clearTimeout(timer);
			timer = setTimeout(() => {
				timer = undefined;
				callback();
			}, timeout);
		};
		run.cancel = (): void => {
			clearTimeout(timer);
			timer = undefined;
		};
		return run;
	},
}));
void mock.module('virtual:ec-styles.css', () => ({}));
void mock.module('virtual:ec-runtime', () => ({}));

const { default: ShikiPlugin } = await import('../packages/obsidian/src/main');
const { ShikiSettingsTab } = await import('../packages/obsidian/src/settings/SettingsTab');
const { DEFAULT_SETTINGS } = await import('../packages/obsidian/src/settings/Settings');
const { CodeHighlighter } = await import('../packages/obsidian/src/Highlighter');
const { CodeBlock } = await import('../packages/obsidian/src/CodeBlock');
const { MarkdownView, Plugin } = await import('obsidian');

function createPlugin(): InstanceType<typeof ShikiPlugin> {
	const plugin = new ShikiPlugin({} as App, {} as PluginManifest);
	plugin.settings = structuredClone(DEFAULT_SETTINGS);
	plugin.app = { workspace: { trigger: mock(() => {}) } } as unknown as App;
	return plugin;
}

async function loadPluginWithLanguages(languages: string[]): Promise<InstanceType<typeof ShikiPlugin>> {
	const plugin = createPlugin();
	plugin.app = {
		vault: { on: () => ({}) },
		workspace: { on: () => ({}), trigger: mock(() => {}), getLeavesOfType: () => [] },
	} as unknown as App;
	plugin.loadSettings = async () => {};
	plugin.addSettingTab = mock(() => {});
	plugin.registerInlineCodeProcessor = mock(() => {});
	plugin.registerEditorExtension = mock(() => {});
	plugin.registerEvent = mock(() => {});
	plugin.registerPrismPlugin = mock(async () => {});
	plugin.addCommand = mock((command: Command) => command);
	const load = spyOn(CodeHighlighter.prototype, 'load').mockResolvedValue();
	const unload = spyOn(CodeHighlighter.prototype, 'unload').mockResolvedValue();
	const names = spyOn(CodeHighlighter.prototype, 'obsidianSafeLanguageNames').mockImplementation(() =>
		languages.filter(language => !plugin.loadedSettings.disabledLanguages.includes(language)),
	);
	try {
		await plugin.onload();
	} finally {
		load.mockRestore();
		unload.mockRestore();
		names.mockRestore();
	}
	plugin.highlighter.unload = mock(async () => {});
	plugin.highlighter.load = mock(async () => {});
	plugin.highlighter.obsidianSafeLanguageNames = () => languages.filter(language => !plugin.loadedSettings.disabledLanguages.includes(language));
	Reflect.set(plugin, 'settingTab', { update: () => {} });
	return plugin;
}

test('control changes persist immediately and reload once after the last change', async () => {
	const plugin = createPlugin();
	const save = mock(async () => {});
	const reload = mock(async () => {});
	plugin.saveData = save;
	plugin.reloadHighlighter = reload;
	const tab = new ShikiSettingsTab(plugin);
	try {
		await tab.setControlValue('ecDefaultWrap', true);
		expect(plugin.settings.ecDefaultWrap).toBe(true);
		expect(save).toHaveBeenCalledTimes(1);
		await Bun.sleep(600);
		await tab.setControlValue('inlineHighlighting', false);
		await Bun.sleep(600);
		expect(reload).toHaveBeenCalledTimes(0);
		await Bun.sleep(500);
		expect(reload).toHaveBeenCalledTimes(1);
	} finally {
		plugin.scheduleHighlighterReload.cancel();
	}
});

test('unloading cancels a pending settings reload', async () => {
	const plugin = createPlugin();
	const reload = mock(async () => {});
	const unload = mock(async () => {});
	plugin.reloadHighlighter = reload;
	plugin.highlighter = { unload } as unknown as typeof plugin.highlighter;
	plugin.scheduleHighlighterReload();
	plugin.onunload();
	await Bun.sleep(1100);
	expect(reload).toHaveBeenCalledTimes(0);
	expect(unload).toHaveBeenCalledTimes(1);
});

test('Shiki filters its code blocks and removes only its own Prism hook on unload', async () => {
	const hookName = 'before-all-elements-highlight';
	const otherHook = mock(() => {});
	const callbacks: PrismHooks.HookCallback[] = [otherHook];
	const prism = {
		hooks: {
			all: { [hookName]: callbacks },
			add(name: string, callback: PrismHooks.HookCallback) {
				expect(name).toBe(hookName);
				callbacks.push(callback);
			},
		},
	};
	const container = document.createElement('div');
	container.className = 'expressive-code';
	const shikiCode = container.appendChild(document.createElement('pre')).appendChild(document.createElement('code'));
	const otherCode = document.createElement('code');

	for (let cycle = 0; cycle < 2; cycle++) {
		const plugin = createPlugin();
		plugin.highlighter = { unload: async () => {} } as unknown as typeof plugin.highlighter;
		loadPrism.mockResolvedValueOnce(prism);
		try {
			await plugin.registerPrismPlugin();
			expect(callbacks).toHaveLength(2);
			const env = { elements: [shikiCode, otherCode] };
			callbacks[1](env);
			expect(env.elements).toEqual([otherCode]);
		} finally {
			plugin.unload();
		}
		expect(callbacks).toEqual([otherHook]);
	}
});

test('Prism finishing loading after Shiki unloads leaves no hook', async () => {
	const plugin = createPlugin();
	plugin.highlighter = { unload: async () => {} } as unknown as typeof plugin.highlighter;
	const prism = Promise.withResolvers<unknown>();
	const add = mock(() => {});
	loadPrism.mockReturnValueOnce(prism.promise);

	const registering = plugin.registerPrismPlugin();
	plugin.unload();
	prism.resolve({ hooks: { add } });
	await registering;
	expect(add).not.toHaveBeenCalled();
});

test('overlapping reloads without an editor rebuild sequentially and refresh theme choices', async () => {
	const plugin = createPlugin();
	const events: string[] = [];
	plugin.highlighter = {
		unload: async () => {
			events.push('unload');
		},
		obsidianSafeLanguageNames: () => [],
		load: async () => {
			events.push('load');
			await Bun.sleep(10);
			events.push('loaded');
		},
	} as unknown as typeof plugin.highlighter;
	plugin.activeCodeBlocks = new Map();
	expect(plugin.updateCm6Plugin).toBeUndefined();
	// onload normally installs the tab; avoid loading the real engines in this test.
	Reflect.set(plugin, 'settingTab', { update: () => events.push('update') });
	await Promise.all([plugin.reloadHighlighter(), plugin.reloadHighlighter()]);
	expect(events).toEqual(['unload', 'load', 'loaded', 'update', 'unload', 'load', 'loaded', 'update']);
});

test('deleting an excluded language persists it and refreshes the list', async () => {
	const plugin = createPlugin();
	plugin.settings.disabledLanguages = ['rust', 'typescript'];
	plugin.highlighter = { customThemes: [], supportedLanguages: ['rust', 'typescript'] } as unknown as typeof plugin.highlighter;
	const save = mock(async () => {});
	plugin.saveData = save;
	const tab = new ShikiSettingsTab(plugin);
	const refresh = mock(() => {});
	const list = tab.getSettingDefinitions().find(item => 'type' in item && item.type === 'list');
	if (!list || !('onDelete' in list)) {
		throw new Error('Excluded languages list missing');
	}
	const updated = new Promise<void>(resolve => {
		tab.update = () => {
			refresh();
			resolve();
		};
	});
	try {
		list.onDelete!(0);
		await updated;
		expect(plugin.settings.disabledLanguages).toEqual(['typescript']);
		expect(save).toHaveBeenCalledTimes(1);
		expect(refresh).toHaveBeenCalledTimes(1);
	} finally {
		plugin.scheduleHighlighterReload.cancel();
	}
});

test('reloads refresh excluded and custom language registrations in Reading view and Live Preview', async () => {
	const plugin = createPlugin();
	plugin.settings.disabledLanguages = ['rust'];
	plugin.loadedSettings = structuredClone(plugin.settings);
	let languages = ['rust', 'typescript'];
	plugin.highlighter = {
		unload: async () => {},
		load: async () => {},
		obsidianSafeLanguageNames: () => languages.filter(language => !plugin.loadedSettings.disabledLanguages.includes(language)),
	} as unknown as typeof plugin.highlighter;
	plugin.activeCodeBlocks = new Map();
	const view = new MarkdownView({} as WorkspaceLeaf);
	const rerender = mock(() => {});
	const notify = mock(() => {});
	view.previewMode.rerender = rerender;
	plugin.app = { workspace: { getLeavesOfType: () => [{ view }], trigger: notify } } as unknown as App;
	const refresh = mock(() => {});
	Reflect.set(plugin, 'settingTab', { update: refresh });
	await plugin.reloadHighlighter();
	expect([...registeredProcessors.values()]).toEqual(['typescript']);
	expect([...livePreviewHandlers.keys()]).toEqual(['typescript']);

	plugin.settings.disabledLanguages = [];
	await plugin.reloadHighlighter();
	expect([...registeredProcessors.values()].sort()).toEqual(['rust', 'typescript']);
	expect([...livePreviewHandlers.keys()].sort()).toEqual(['rust', 'typescript']);

	plugin.settings.disabledLanguages = ['typescript'];
	await plugin.reloadHighlighter();
	expect([...registeredProcessors.values()]).toEqual(['rust']);
	expect([...livePreviewHandlers.keys()]).toEqual(['rust']);

	languages = ['rust', 'custom'];
	await plugin.reloadHighlighter();
	expect([...registeredProcessors.values()].sort()).toEqual(['custom', 'rust']);
	expect([...livePreviewHandlers.keys()].sort()).toEqual(['custom', 'rust']);
	expect(rerender).toHaveBeenCalledTimes(4);
	expect(refresh).toHaveBeenCalledTimes(4);
	expect(notify).toHaveBeenCalledTimes(4);
	expect(notify).toHaveBeenLastCalledWith('post-processor-change');

	await plugin.reloadHighlighter();
	expect(registeredProcessors.size).toBe(2);
	expect(livePreviewHandlers.size).toBe(2);
	expect(rerender).toHaveBeenCalledTimes(4);
	expect(notify).toHaveBeenCalledTimes(4);
});

test('ABAP and SQL share the Shiki handler across Reading view and Live Preview and are removed on unload', async () => {
	const plugin = await loadPluginWithLanguages(['abap', 'sql']);
	try {
		for (const language of ['abap', 'sql']) {
			const handler = livePreviewHandlers.get(language);
			expect(handler).toBeDefined();
			const processor = [...registeredProcessors.keys()].find(item => registeredProcessors.get(item) === language)!;
			expect(processorHandlers.get(processor)).toBe(handler);
			expect(processor.sortOrder).toBe(1000);
			const addChild = mock((_child: InstanceType<typeof CodeBlock>) => {});
			const ctx = { sourcePath: 'test.md', addChild } as unknown as MarkdownPostProcessorContext;
			await handler!('code', document.createElement('div'), ctx);
			expect(addChild).toHaveBeenCalledTimes(1);
			const codeBlock = addChild.mock.calls[0][0];
			expect(codeBlock).toBeInstanceOf(CodeBlock);
			expect(codeBlock.language).toBe(language);
		}
	} finally {
		plugin.unload();
	}
	expect(registeredProcessors.size).toBe(0);
	expect(livePreviewHandlers.size).toBe(0);
	expect(plugin.app.workspace.trigger).toHaveBeenCalledTimes(2);
});

test('excluding, re-enabling and releasing a language leaves another plugin intact when Shiki unloads', async () => {
	const plugin = await loadPluginWithLanguages(['sql']);
	class OtherPlugin extends Plugin {}
	const otherPlugin = new OtherPlugin(plugin.app, {} as PluginManifest);
	try {
		plugin.settings.disabledLanguages = ['sql'];
		await plugin.reloadHighlighter();
		expect(registeredProcessors.size).toBe(0);
		expect(livePreviewHandlers.has('sql')).toBe(false);

		plugin.settings.disabledLanguages = [];
		await plugin.reloadHighlighter();
		expect(registeredProcessors.size).toBe(1);
		expect(livePreviewHandlers.has('sql')).toBe(true);

		plugin.settings.disabledLanguages = ['sql'];
		await plugin.reloadHighlighter();
		const otherHandler = mock(() => {});
		const otherProcessor = otherPlugin.registerMarkdownCodeBlockProcessor('sql', otherHandler);
		plugin.unload();
		expect(livePreviewHandlers.get('sql')).toBe(otherHandler);
		expect([...registeredProcessors.keys()]).toEqual([otherProcessor]);
	} finally {
		plugin.unload();
		otherPlugin.unload();
	}
});

test('a language already owned by another plugin leaves no orphan Reading processor or unload cleanup', async () => {
	const otherHandler = mock(() => {});
	previewRenderer.registerCodeBlockPostProcessor('sql', otherHandler);
	const warn = spyOn(console, 'warn').mockImplementation(() => {});
	let plugin: InstanceType<typeof ShikiPlugin> | undefined;
	try {
		plugin = await loadPluginWithLanguages(['sql']);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(registeredProcessors.size).toBe(0);
		expect(livePreviewHandlers.get('sql')).toBe(otherHandler);
		plugin.unload();
		expect(livePreviewHandlers.get('sql')).toBe(otherHandler);
		expect(plugin.app.workspace.trigger).not.toHaveBeenCalled();
	} finally {
		plugin?.unload();
		warn.mockRestore();
	}
});

test('the original reload command is registered and reloads immediately', async () => {
	const plugin = createPlugin();
	plugin.app = {
		vault: { on: () => ({}) },
		workspace: { on: () => ({}) },
	} as unknown as App;
	plugin.loadSettings = async () => {};
	plugin.addSettingTab = mock(() => {});
	plugin.register = mock(() => {});
	plugin.registerInlineCodeProcessor = mock(() => {});
	plugin.registerEditorExtension = mock(() => {});
	plugin.registerEvent = mock(() => {});
	plugin.registerPrismPlugin = mock(async () => {});
	const addCommand = mock((command: Command) => command);
	plugin.addCommand = addCommand;
	const load = spyOn(CodeHighlighter.prototype, 'load').mockResolvedValue();
	const names = spyOn(CodeHighlighter.prototype, 'obsidianSafeLanguageNames').mockReturnValue([]);
	const reload = mock(async () => {});
	plugin.reloadHighlighter = reload;
	try {
		await plugin.onload();
		const command = addCommand.mock.calls[0][0];
		expect(command.id).toBe('reload-highlighter');
		plugin.scheduleHighlighterReload();
		command.callback!();
		expect(reload).toHaveBeenCalledTimes(1);
		await Bun.sleep(1100);
		expect(reload).toHaveBeenCalledTimes(1);
	} finally {
		load.mockRestore();
		names.mockRestore();
		plugin.scheduleHighlighterReload.cancel();
	}
});
