export function isHiddenOption(option: Element) {
  const list = scrollerOf(option);
  if (list === null) return false;
  const { top, bottom } = option.getBoundingClientRect();
  const shown = list.getBoundingClientRect();
  const middle = (top + bottom) / 2;
  return middle < shown.top || middle > shown.bottom;
}

export function revealHiddenOption(option: Element | null) {
  if (option === null || !isHiddenOption(option)) return false;
  option.scrollIntoView({ block: "nearest" });
  return true;
}

function scrollerOf(element: Element) {
  let parent = element.parentElement;
  while (
    parent !== null &&
    !/auto|scroll/.test(getComputedStyle(parent).overflowY)
  )
    parent = parent.parentElement;
  return parent;
}
