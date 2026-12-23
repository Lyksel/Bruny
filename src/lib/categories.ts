export const CATEGORY_ICONS: Record<string, string> = {
  'image-gen': '\u{1F3A8}',
  'analytics': '\u{1F4CA}',
  'research': '\u{1F50D}',
  'lead-magnet': '\u{1F9F2}',
  'game': '\u{1F3AE}',
  'dev': '\u{1F6E0}\u{FE0F}',
}

export function categoryIcon(category: string): string {
  return CATEGORY_ICONS[category] ?? '\u{1F4C1}'
}

const CATEGORY_COLORS: Record<string, string> = {
  'project': '#57b4ff', 'image-gen': '#ff7fb0', 'analytics': '#3fdcb0', 'research': '#ffc93f',
  'lead-magnet': '#ff9a62', 'game': '#b18cff', 'dev': '#9ed84f',
}
const OTHER_COLORS = Object.values(CATEGORY_COLORS)

/** A category's accent as the `--cat` variable. A new category keeps the color its name gives it. */
export function categoryStyle(category: string) {
  const sum = [...(category || '')].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 0)
  return { '--cat': CATEGORY_COLORS[category] ?? OTHER_COLORS[sum % OTHER_COLORS.length] } as React.CSSProperties
}
