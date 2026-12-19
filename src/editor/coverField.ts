import { h } from '../dom';
import type { CoverChoice } from './videoFields';

/**
 * "Imagen de la postal": tira de miniaturas con radios. La primera opción es
 * "Automática" (primera foto → primer video → entrada); el resto, todo lo que hay
 * cargado en el formulario en este momento, guardado o recién elegido.
 *
 * Los campos de fotos/videos/entrada llaman a `refresh()` cuando cambian. Si la
 * opción elegida desaparece (se quitó esa foto), vuelve a "Automática".
 */
export function coverField(current: string | undefined, sources: () => CoverChoice[]) {
  let selected = current ?? '';
  const list = h('div', { class: 'ed-cover', role: 'radiogroup', 'aria-label': 'Imagen de la postal' });

  const option = (token: string, label: string, src?: string) => {
    const radio = h('input', { type: 'radio', name: 'cover', value: token, checked: token === selected });
    radio.addEventListener('change', () => (selected = token));
    return h(
      'label',
      { class: 'ed-cover__opt', title: label },
      radio,
      src ? h('img', { src, alt: '' }) : h('span', { class: 'ed-cover__auto' }, 'Auto'),
      h('small', null, label),
    );
  };

  function refresh() {
    const choices = sources();
    if (selected && !choices.some((c) => c.token === selected)) selected = '';
    list.replaceChildren(option('', 'Automática'), ...choices.map((c) => option(c.token, c.label, c.src)));
  }

  const el = h('div', { class: 'ed-photos-wrap' }, list, h('small', { class: 'muted' }, 'La que se ve en el listado de recitales. Si no hay fotos ni videos, se usa la entrada.'));
  return { el, refresh, value: () => selected };
}
