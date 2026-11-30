import type { MarkdownPostProcessor } from 'obsidian';
import { MarkdownPreviewRenderer } from 'obsidian';
import { CodeBlock } from 'packages/obsidian/src/CodeBlock';
import type ShikiPlugin from 'packages/obsidian/src/main';

type CodeBlockHandler = Parameters<typeof MarkdownPreviewRenderer.createCodeBlockPostProcessor>[1];

// Obsidian's public API cannot release Live Preview handlers before plugin unload.
// Manage both renderer registrations explicitly so excluded languages are fully released.
const codeBlockRenderer = MarkdownPreviewRenderer as typeof MarkdownPreviewRenderer & {
	registerCodeBlockPostProcessor(language: string, handler: CodeBlockHandler): void;
	unregisterCodeBlockPostProcessor(language: string): void;
};

export class CodeBlockProcessorManager {
	private readonly processors = new Map<string, MarkdownPostProcessor>();

	constructor(private readonly plugin: ShikiPlugin) {}

	handles(language: string): boolean {
		return this.processors.has(language);
	}

	sync(languageNames: Iterable<string>): boolean {
		const languages = new Set(languageNames);
		let changed = false;
		for (const [language, processor] of this.processors) {
			if (!languages.has(language)) {
				codeBlockRenderer.unregisterCodeBlockPostProcessor(language);
				MarkdownPreviewRenderer.unregisterPostProcessor(processor);
				this.processors.delete(language);
				changed = true;
			}
		}

		for (const language of languages) {
			if (this.handles(language)) {
				continue;
			}
			try {
				this.registerLanguage(language);
				changed = true;
			} catch (e) {
				console.warn(`Failed to register code block processor for ${language}.`, e);
			}
		}
		if (changed) {
			this.plugin.app.workspace.trigger('post-processor-change');
		}
		return changed;
	}

	dispose(): void {
		this.sync([]);
	}

	private registerLanguage(language: string): void {
		const handler: CodeBlockHandler = async (source, el, ctx) => {
			// Keep Obsidian's hidden frontmatter code block hidden.
			if (el.parentElement?.classList.contains('mod-frontmatter')) {
				return;
			}
			ctx.addChild(new CodeBlock(this.plugin, el, source, language, ctx));
		};
		const processor = MarkdownPreviewRenderer.createCodeBlockPostProcessor(language, handler);
		// Check Live Preview ownership before registering the Reading view processor.
		// A duplicate language must not leave an orphan Reading view processor behind.
		codeBlockRenderer.registerCodeBlockPostProcessor(language, handler);
		MarkdownPreviewRenderer.registerPostProcessor(processor, 1000);
		this.processors.set(language, processor);
	}
}
