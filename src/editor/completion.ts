import type { Completion, CompletionContext, CompletionResult, CompletionSource } from '@codemirror/autocomplete';
import type { EditorView } from '@codemirror/view';
import { tagText } from '../core/title';

function applyLink(title: string, closer: string) {
  return (view: EditorView, _c: Completion, from: number, to: number) => {
    const hasCloser = view.state.sliceDoc(to, to + closer.length) === closer;
    view.dispatch({
      changes: { from, to, insert: hasCloser ? title : title + closer },
      selection: { anchor: from + title.length + closer.length },
      userEvent: 'input.complete',
    });
  };
}

/** [[ / [ / # の後でページ名を補完する */
export function linkCompletion(titles: () => string[]): CompletionSource {
  return (ctx: CompletionContext): CompletionResult | null => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const before = line.text.slice(0, ctx.pos - line.from);

    const wiki = /\[\[([^[\]|#]*)$/.exec(before);
    if (wiki) {
      return {
        from: ctx.pos - wiki[1].length,
        options: titles().map((t) => ({ label: t, type: 'page', apply: applyLink(t, ']]') })),
        validFor: /^[^[\]|#]*$/,
      };
    }

    const bracket = /(?:^|[^[!\]])\[([^[\]]*)$/.exec(before);
    if (bracket && (bracket[1] || ctx.explicit) && !/^[*/\-_]+\s/.test(bracket[1])) {
      return {
        from: ctx.pos - bracket[1].length,
        options: titles().map((t) => ({ label: t, type: 'page', apply: applyLink(t, ']') })),
        validFor: /^[^[\]]*$/,
      };
    }

    const tag = /(?:^|\s)#([^\s#[\]]*)$/.exec(before);
    if (tag && (tag[1] || ctx.explicit)) {
      return {
        from: ctx.pos - tag[1].length,
        options: titles().map((t) => ({ label: t, type: 'tag', apply: tagText(t) })),
        validFor: /^[^\s#[\]]*$/,
      };
    }
    return null;
  };
}
