// The Face tab of the Tara body: face shape sliders and expressions, all stored as ordinary body values.
import { expressionPresets, shapeGroups } from '../tara/expressions.js';
import { button, component, div, groupBy, section } from './ui.js';

export function taraFacePanel(ctx) {
  const groups = groupBy(ctx.body.controls);
  const sliders = list => list.map(c => component(ctx, c, s => s.targets));
  const panel = div('param-body');
  if (ctx.sub !== 'Expression') {
    for (const name of shapeGroups) if (groups[name]) panel.append(section(ctx, name, sliders(groups[name]), name === 'Head'));
    return panel;
  }
  const units = groups.Expression ?? [];
  const apply = preset => ctx.edit(s => {
    for (const c of units) {
      const value = preset[c.id.slice(2)];
      if (value) s.targets[c.id] = value;
      else delete s.targets[c.id];
    }
  }, 'commit', { panel: true });
  panel.append(div('pad', ...Object.entries(expressionPresets).map(([name, preset]) => button(name, () => apply(preset), '', 'secondary small'))));
  const parts = groupBy(units.map(c => ({ ...c, group: c.label.split(' ')[0] })));
  for (const [name, list] of Object.entries(parts)) panel.append(section(ctx, name, sliders(list), false));
  return panel;
}
