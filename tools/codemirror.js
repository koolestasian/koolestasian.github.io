import {minimalSetup} from 'codemirror';
import {markdown} from '@codemirror/lang-markdown';
import {GFM} from '@lezer/markdown';
import {EditorView, keymap} from '@codemirror/view';
import {indentWithTab} from '@codemirror/commands';

export function mount(parent, doc, onChange, onImages) {
  function transfer(event, view) {
    const data = event.clipboardData || event.dataTransfer;
    const files = Array.from(data.files);
    if (!files.length) return false;
    event.preventDefault();
    const pos = event.type === 'drop' && view.posAtCoords({x:event.clientX, y:event.clientY});
    if (typeof pos === 'number') view.dispatch({selection:{anchor:pos}});
    onImages(files);
    return true;
  }
  return new EditorView({parent, doc, extensions:[
    EditorView.cspNonce.of(document.querySelector('script[nonce]').nonce),
    minimalSetup, markdown({extensions:GFM}), EditorView.lineWrapping, keymap.of([indentWithTab]),
    EditorView.contentAttributes.of({'aria-label':'Post body', name:'story', spellcheck:'true'}),
    EditorView.domEventHandlers({drop:transfer, paste:transfer}),
    EditorView.updateListener.of(update => {
      if (update.docChanged) onChange(update.state.doc.toString());
    })
  ]});
}
