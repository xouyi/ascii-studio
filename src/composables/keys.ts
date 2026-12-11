// Shared rules for global keyboard shortcuts.

const TEXT_FIELD = 'input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=color]), textarea, select, [contenteditable=""], [contenteditable="true"]'
/** Elements that act on Space themselves. */
const PRESSABLE = 'input[type=color], button, a[href], summary, [role=button], [role=switch], [role=checkbox], [role=radio], [role=tab], [role=slider], [role=combobox], [role=option], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio]'
/** Elements that act on the arrow keys themselves. */
const ARROWED = '[role=slider], [role=tab], [role=radio], [role=combobox], [role=option], [role=listbox], [role=menu], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=spinbutton], [data-slot=toggle-group-item], [data-arrows]'

function el(t: EventTarget | null): Element | null {
  return t instanceof Element ? t : null
}

/** The focus is in a field where typing must not trigger shortcuts. */
export function isTyping(t: EventTarget | null): boolean {
  return !!el(t)?.closest(TEXT_FIELD)
}
export function takesSpace(t: EventTarget | null): boolean {
  return !!el(t)?.closest(PRESSABLE)
}
/** Letter keys on these select an item by typing its first letter. */
export function takesLetters(t: EventTarget | null): boolean {
  return !!el(t)?.closest('[role=combobox], [role=listbox]')
}
export function takesArrows(t: EventTarget | null): boolean {
  return !!el(t)?.closest(ARROWED)
}
/** A modal dialog or menu is open: it owns the keyboard. */
export function overlayOpen(): boolean {
  return !!document.querySelector('[role=dialog], [role=alertdialog], [role=menu], [role=listbox]')
}
