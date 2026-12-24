export function rootFontSize() {
  return Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
}
