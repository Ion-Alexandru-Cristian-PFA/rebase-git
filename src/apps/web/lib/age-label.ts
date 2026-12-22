import { useSyncExternalStore } from "react";

const minute = 60_000;
const dayAndMonth = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
});
const dayMonthAndYear = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function useNow() {
  return useSyncExternalStore(everyMinute, currentMinute, currentMinute);
}

export function ageLabel(seconds: number, now = Date.now()) {
  const elapsed = Math.max(0, now / 1_000 - seconds);
  if (elapsed < 60) return "now";
  if (elapsed < 3_600) return `${Math.floor(elapsed / 60)} min ago`;
  if (elapsed < 86_400) return `${Math.floor(elapsed / 3_600)} h ago`;
  const date = new Date(seconds * 1_000);
  const yesterday = new Date(now - 86_400_000);
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return shortDate(date, new Date(now));
}

export function shortDate(date: Date, now: Date) {
  return (
    date.getFullYear() === now.getFullYear() ? dayAndMonth : dayMonthAndYear
  ).format(date);
}

function currentMinute() {
  return Math.floor(Date.now() / minute) * minute;
}

function everyMinute(changed: () => void) {
  const timer = setInterval(changed, minute);
  return () => clearInterval(timer);
}
