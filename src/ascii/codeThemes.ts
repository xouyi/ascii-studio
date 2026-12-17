/** Editor colour themes for the code panel. The HUD is drawn on the art, so `hud` and `hudAccent` stay light even in the light theme. */
export interface CodeTheme {
  id: string; label: string
  bg: string; border: string; text: string; muted: string; lineNo: string
  keyword: string; number: string; string: string; comment: string; call: string
  cursorLine: string; cursor: string; hud: string; hudAccent: string
}

const t = (id: string, label: string, bg: string, border: string, text: string, muted: string, lineNo: string, keyword: string, number: string, string: string, comment: string, call: string, cursorLine: string, cursor: string, hud: string, hudAccent: string): CodeTheme =>
  ({ id, label, bg, border, text, muted, lineNo, keyword, number, string, comment, call, cursorLine, cursor, hud, hudAccent })

export const CODE_THEMES: readonly CodeTheme[] = [
  t('midnight', 'Midnight', '#07090c', '#1b2028', '#d1d5db', '#6b7280', '#4b5563', '#f97316', '#f97316', '#86efac', '#6b7280', '#facc15', 'rgba(239,68,68,0.12)', '#d1d5db', '#9ca3af', '#f87171'),
  t('dracula', 'Dracula', '#282a36', '#44475a', '#f8f8f2', '#6272a4', '#6272a4', '#ff79c6', '#bd93f9', '#f1fa8c', '#6272a4', '#50fa7b', 'rgba(68,71,90,0.5)', '#f8f8f0', '#f8f8f2', '#ff79c6'),
  t('monokai', 'Monokai', '#272822', '#3e3d32', '#f8f8f2', '#75715e', '#90908a', '#f92672', '#ae81ff', '#e6db74', '#75715e', '#a6e22e', 'rgba(62,61,50,0.6)', '#f8f8f0', '#f8f8f2', '#fd971f'),
  t('one-dark', 'One Dark', '#282c34', '#181a1f', '#abb2bf', '#5c6370', '#4b5263', '#c678dd', '#d19a66', '#98c379', '#5c6370', '#61afef', 'rgba(99,109,131,0.15)', '#528bff', '#abb2bf', '#e06c75'),
  t('nord', 'Nord', '#2e3440', '#3b4252', '#d8dee9', '#616e88', '#4c566a', '#81a1c1', '#b48ead', '#a3be8c', '#616e88', '#88c0d0', 'rgba(67,76,94,0.5)', '#d8dee9', '#d8dee9', '#88c0d0'),
  t('tokyo-night', 'Tokyo Night', '#1a1b26', '#16161e', '#a9b1d6', '#565f89', '#3b4261', '#bb9af7', '#ff9e64', '#9ece6a', '#565f89', '#7aa2f7', 'rgba(41,46,66,0.6)', '#c0caf5', '#c0caf5', '#7aa2f7'),
  t('github-dark', 'GitHub Dark', '#0d1117', '#30363d', '#c9d1d9', '#8b949e', '#6e7681', '#ff7b72', '#79c0ff', '#a5d6ff', '#8b949e', '#d2a8ff', 'rgba(110,118,129,0.1)', '#58a6ff', '#c9d1d9', '#58a6ff'),
  t('solarized-dark', 'Solarized Dark', '#002b36', '#073642', '#839496', '#586e75', '#586e75', '#859900', '#d33682', '#2aa198', '#586e75', '#268bd2', 'rgba(7,54,66,0.8)', '#93a1a1', '#93a1a1', '#b58900'),
  t('gruvbox', 'Gruvbox Dark', '#282828', '#3c3836', '#ebdbb2', '#928374', '#7c6f64', '#fb4934', '#d3869b', '#b8bb26', '#928374', '#fabd2f', 'rgba(60,56,54,0.7)', '#ebdbb2', '#ebdbb2', '#fe8019'),
  t('github-light', 'GitHub Light', '#ffffff', '#d0d7de', '#24292f', '#6e7781', '#8c959f', '#cf222e', '#0550ae', '#0a3069', '#6e7781', '#8250df', 'rgba(129,139,152,0.12)', '#0969da', '#e6edf3', '#79c0ff'),
]

export const DEFAULT_THEME = 'midnight'
export const isTheme = (id: unknown): id is string => CODE_THEMES.some((th) => th.id === id)
export const codeTheme = (id: string | undefined): CodeTheme => CODE_THEMES.find((th) => th.id === id) ?? CODE_THEMES[0]!
