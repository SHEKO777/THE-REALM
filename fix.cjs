const fs = require('fs');
const path = './apps/web/src/features/map/art/palette.ts';
let content = fs.readFileSync(path, 'utf8');
const lines = content.split('\n');
// We are going to replace lines 209 to 220 (0-indexed) with the new lines.
const newLines = [
  'export function factionFor(key: string): Faction {',
  '  const h = hash32(key);',
  '  const hue = FACTION_HUES[h % FACTION_HUES.length]!;',
  '  const sat = 34 + (Math.floor(h / FACTION_HUES.length) % 4) * 7;',
  '    return {',
  '    hue,',
  '    sat,',
  '    wash: `hsl(${hue} ${sat}% 46% / 0.30)`,',
  '    line: `hsl(${hue} ${sat + 8}% 62%)`,',
  '    bright: `hsl(${hue} ${sat + 14}% 76%)`,',
  '    deep: `hsl(${hue} ${sat + 4}% 22%)`,',
  '    };',
  '}'
];
lines.splice(209, 12, ...newLines);
fs.writeFileSync(path, lines.join('\n'));
console.log('Fixed');