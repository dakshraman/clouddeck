import type { KeyboardEvent } from "react";

export function handleTabListKeyDown<T extends string>(
  event: KeyboardEvent<HTMLButtonElement>,
  ids: readonly T[],
  currentIndex: number,
  onSelect: (id: T) => void,
  idPrefix: string,
  orientation: "horizontal" | "vertical" | "both" = "horizontal"
) {
  const prevKeys =
    orientation === "vertical"
      ? ["ArrowUp"]
      : orientation === "both"
        ? ["ArrowLeft", "ArrowUp"]
        : ["ArrowLeft"];
  const nextKeys =
    orientation === "vertical"
      ? ["ArrowDown"]
      : orientation === "both"
        ? ["ArrowRight", "ArrowDown"]
        : ["ArrowRight"];

  let nextIndex: number | null = null;
  if (nextKeys.includes(event.key)) {
    nextIndex = (currentIndex + 1) % ids.length;
  } else if (prevKeys.includes(event.key)) {
    nextIndex = (currentIndex - 1 + ids.length) % ids.length;
  } else if (event.key === "Home") {
    nextIndex = 0;
  } else if (event.key === "End") {
    nextIndex = ids.length - 1;
  }

  if (nextIndex === null) return;
  event.preventDefault();
  const nextId = ids[nextIndex];
  onSelect(nextId);
  document.getElementById(`${idPrefix}-${nextId}`)?.focus();
}
