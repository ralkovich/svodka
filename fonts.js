// Шрифти на вибір, ті самі, що у «Фінанси». Вибір зберігається на цьому пристрої.
export const FONTS = [
  { id: 'Verdana', stack: 'Verdana, Geneva, sans-serif' },
  { id: 'SF', label: 'Системний SF', stack: '-apple-system, system-ui, "Helvetica Neue", sans-serif' },
  ...['Inter', 'Roboto', 'Open Sans', 'Montserrat', 'Manrope', 'IBM Plex Sans', 'Rubik', 'Nunito', 'Golos Text', 'Fira Sans'].map(g => ({ id: g, g, stack: `'${g}', sans-serif` })),
];
export const fontById = id => FONTS.find(f => f.id === id) || FONTS[0];

export function loadFonts(list) {
  for (const { g } of list) {
    const id = g && 'gf-' + g.replace(/ /g, '');
    if (!id || document.getElementById(id)) continue;
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.id = id;
    l.href = `https://fonts.googleapis.com/css2?family=${g.replace(/ /g, '+')}:wght@400;600;700&display=swap`;
    document.head.append(l);
  }
}
export function applyFont(id) {
  const f = fontById(id);
  loadFonts([f]);
  document.documentElement.style.setProperty('--ff', f.stack);
}
