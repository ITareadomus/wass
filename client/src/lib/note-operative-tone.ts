export type NoteCategoryTone = { title: string; header: string; border: string; chip: string };

export function noteIndexChipLabel(name: string): string {
  const label = name.toLocaleLowerCase("it");
  if (label.includes("ritir") && label.includes("consegn")) return "Ritiri / Consegne";
  return name;
}

export function noteCategoryTone(name: string, dayOnly = false): NoteCategoryTone {
  const label = name.toLocaleLowerCase("it");
  const key = dayOnly
    ? "gray"
    : label.includes("note generali")
      ? "teal"
      : label.includes("straordinar")
        ? "purple"
        : label.includes("non fare") || label.includes("da non")
          ? "red"
          : label.includes("svest")
            ? "blue"
            : label.includes("ritir") || label.includes("consegn")
              ? "fuchsia"
              : label.includes("spostament") || label.includes("ripianif")
                ? "orange"
                : label.includes("doppi")
                  ? "yellow"
                  : "gray";
  const tones: Record<string, NoteCategoryTone> = {
    yellow: {
      title: "text-yellow-800 dark:text-yellow-200",
      header: "bg-yellow-100 dark:bg-yellow-950/50",
      border: "border-yellow-500",
      chip: "border-yellow-600 bg-yellow-100 text-yellow-900 dark:border-yellow-400 dark:bg-yellow-950 dark:text-yellow-200",
    },
    red: {
      title: "text-red-700 dark:text-red-300",
      header: "bg-red-100 dark:bg-red-950/50",
      border: "border-red-500",
      chip: "border-red-500 bg-red-100 text-red-800 dark:border-red-400 dark:bg-red-950 dark:text-red-200",
    },
    blue: {
      title: "text-blue-800 dark:text-blue-200",
      header: "bg-blue-100 dark:bg-blue-950/50",
      border: "border-blue-600",
      chip: "border-blue-600 bg-blue-100 text-blue-900 dark:border-blue-400 dark:bg-blue-950 dark:text-blue-200",
    },
    purple: {
      title: "text-purple-800 dark:text-purple-200",
      header: "bg-purple-100 dark:bg-purple-950/50",
      border: "border-purple-600",
      chip: "border-purple-600 bg-purple-100 text-purple-900 dark:border-purple-400 dark:bg-purple-950 dark:text-purple-200",
    },
    fuchsia: {
      title: "text-pink-700 dark:text-pink-200",
      header: "bg-pink-100 dark:bg-pink-950/50",
      border: "border-pink-500",
      chip: "border-pink-500 bg-pink-100 text-pink-800 dark:border-pink-400 dark:bg-pink-950 dark:text-pink-200",
    },
    orange: {
      title: "text-orange-800 dark:text-orange-200",
      header: "bg-orange-100 dark:bg-orange-950/50",
      border: "border-orange-500",
      chip: "border-orange-500 bg-orange-100 text-orange-900 dark:border-orange-400 dark:bg-orange-950 dark:text-orange-200",
    },
    teal: {
      title: "text-teal-800 dark:text-teal-200",
      header: "bg-teal-100 dark:bg-teal-950/50",
      border: "border-teal-600",
      chip: "border-teal-600 bg-teal-100 text-teal-900 dark:border-teal-400 dark:bg-teal-950 dark:text-teal-200",
    },
    gray: {
      title: "text-gray-700 dark:text-gray-200",
      header: "bg-gray-100 dark:bg-gray-900/60",
      border: "border-gray-400",
      chip: "border-gray-400 bg-gray-100 text-gray-700 dark:border-gray-500 dark:bg-gray-900 dark:text-gray-200",
    },
  };
  return tones[key];
}
