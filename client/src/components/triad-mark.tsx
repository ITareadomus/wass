import { useId } from "react";
import { cn } from "@/lib/utils";

/** Livello Triade del cleaner, come arriva da ADAM (app_users.triade_level_id). */
export type CleanerTriadeLevel = {
  level_id?: number;
  name?: string;
  weight?: number;
  color?: string;
  color_bg?: string | null;
};

const HEX = /^#[0-9A-Fa-f]{6}$/;
const MAX_TRIAD_DIAMONDS = 6;

function shownDiamondCount(weight: number): number {
  if (!Number.isFinite(weight) || weight < 1) return 0;
  return Math.min(MAX_TRIAD_DIAMONDS, Math.floor(weight));
}

function readHex(value: unknown): string | null {
  const text = String(value ?? "").trim();
  return HEX.test(text) ? text.toUpperCase() : null;
}

function mixHex(from: string, to: string, amount: number): string {
  const parse = (hex: string) => [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
  const [ar, ag, ab] = parse(from);
  const [br, bg, bb] = parse(to);
  const channel = (a: number, b: number) => Math.round(a + (b - a) * amount);
  return `#${[channel(ar, br), channel(ag, bg), channel(ab, bb)]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("")}`.toUpperCase();
}

export function parseCleanerTriade(value: unknown): {
  name: string;
  weight: number;
  color: string;
  colorBg: string;
} | null {
  if (!value || typeof value !== "object") return null;
  const row = value as CleanerTriadeLevel & { colorBg?: string | null };
  const weight = Number(row.weight);
  const color = readHex(row.color);
  const name = String(row.name ?? "").trim();
  if (!Number.isInteger(weight) || weight < 1 || !color || !name) return null;
  const colorBg = readHex(row.color_bg) ?? readHex(row.colorBg) ?? color;
  return {
    name,
    weight,
    color,
    colorBg,
  };
}

function diamondColors(level: { color: string; colorBg: string }) {
  return {
    light: mixHex(level.colorBg, level.color, 0.55),
    mid: mixHex(level.colorBg, level.color, 0.82),
    dark: level.color,
    stroke: level.colorBg,
  };
}

/** Il livello aggiunto, di prova o per la giornata, resta verde anche se il livello successivo ha un altro colore. */
const EXTRA_GREEN = {
  light: "#DCFCE7",
  mid: "#BBF7D0",
  dark: "#86EFAC",
  stroke: "#166534",
};

function Diamond({
  gradientId,
  colors,
  className,
  faded = false,
  sign,
  icon,
  strokeColor,
  fillColor,
  signColor,
  opacity,
}: {
  gradientId: string;
  colors: { light: string; mid: string; dark: string; stroke: string };
  className?: string;
  faded?: boolean;
  sign?: "+" | "-";
  strokeColor?: string;
  fillColor?: string;
  signColor?: string;
  opacity?: number;
}) {
  return (
    <svg viewBox="0 0 10 12" className={cn("shrink-0", className)} style={opacity != null ? { opacity } : undefined} aria-hidden>
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={colors.light} />
          <stop offset="46%" stopColor={colors.mid} />
          <stop offset="100%" stopColor={colors.dark} />
        </linearGradient>
      </defs>
      <path
        d="M5 0.6 L9.25 6 L5 11.4 L0.75 6 Z"
        fill={fillColor ?? `url(#${gradientId})`}
        fillOpacity={fillColor ? 1 : faded ? 0.4 : 1}
        stroke={strokeColor ?? colors.stroke}
        strokeOpacity={strokeColor ? 1 : faded ? 0.85 : 1}
        strokeWidth={strokeColor ? "0.9" : faded ? "0.7" : "0.55"}
        strokeLinejoin="round"
        strokeDasharray={faded ? "1.15 0.75" : undefined}
      />
      {icon === "clock" ? (
        <g
          transform="translate(5 6.15)"
          fill="none"
          stroke="#00E03A"
          strokeWidth="0.5"
          strokeLinecap="round"
        >
          <circle r="1.45" />
          <path d="M0 -0.65 V0.1 H0.65" />
        </g>
      ) : sign ? (
        <text
          x="5"
          y="8.15"
          textAnchor="middle"
          fontSize="6.2"
          fontWeight="700"
          fill={signColor ?? strokeColor ?? colors.dark}
          fontFamily="ui-sans-serif, system-ui, sans-serif"
        >
          {sign}
        </text>
      ) : null}
    </svg>
  );
}

function EmptyDiamond({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 10 12" className={cn("shrink-0 text-foreground", className)} aria-hidden>
      <path
        d="M5 0.6 L9.25 6 L5 11.4 L0.75 6 Z"
        fill="currentColor"
        fillOpacity={0.12}
        stroke="currentColor"
        strokeWidth="0.7"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function TriadDiamondRow({
  level,
  filled,
  total,
  size = "lg",
  className,
}: {
  level: { color: string; colorBg: string } | null;
  filled: number;
  total: number;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, "");
  const dim =
    size === "sm" ? "h-[11px] w-[9px]" : size === "lg" ? "h-10 w-8" : "h-3.5 w-[11px]";
  const colors = level ? diamondColors(level) : null;
  return (
    <span className={cn("inline-flex items-center", size === "lg" ? "gap-1" : "gap-px", className)}>
      {Array.from({ length: total }, (_, index) =>
        index < filled && colors ? (
          <Diamond
            key={index}
            gradientId={`triad-pick-${reactId}-${index}`}
            colors={colors}
            className={dim}
          />
        ) : (
          <EmptyDiamond key={index} className={dim} />
        )
      )}
    </span>
  );
}

export function TaskTriadMark({
  triade,
  size = "md",
  className,
}: {
  /** undefined = ancora in caricamento; null = nessun livello impostato. */
  triade?: CleanerTriadeLevel | null;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  if (triade === undefined) return null;
  const level = parseCleanerTriade(triade);
  if (!level) return null;
  return <CleanerTriadMark triade={triade} size={size} className={className} />;
}

export function CleanerTriadMark({
  triade,
  clockLevel,
  extraGreen = 0,
  size = "md",
  className,
}: {
  triade?: CleanerTriadeLevel | null;
  /** Rombo in più, con l'orologio, per il livello di prova. */
  clockLevel?: CleanerTriadeLevel | null;
  /** Rombi verdi aggiunti sopra il livello vero. L'orologio solo se non sono piccoli. */
  extraGreen?: number;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const level = parseCleanerTriade(triade);
  const raised = parseCleanerTriade(clockLevel);
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, "");
  if (!level) return null;

  const extras = Math.max(0, Math.floor(extraGreen), raised ? 1 : 0);
  const dim =
    size === "sm" ? "h-[11px] w-[9px]" : size === "lg" ? "h-10 w-8" : "h-3.5 w-[11px]";
  const colors = diamondColors(level);

  return (
    <span
      className={cn(
        "inline-flex items-center shrink-0",
        size === "lg" ? "gap-1" : "gap-px",
        className
      )}
      title={extras > 0 ? `${level.name}, livello temporaneo` : level.name}
      aria-label={extras > 0 ? `${level.name}, livello temporaneo` : level.name}
    >
      {Array.from({ length: shownDiamondCount(level.weight) }, (_, index) => (
        <Diamond
          key={index}
          gradientId={`triad-${reactId}-${index}`}
          colors={colors}
          className={dim}
        />
      ))}
      {Array.from({ length: extras }, (_, index) => (
        <Diamond
          key={`extra-${index}`}
          gradientId={`triad-${reactId}-clock-${index}`}
          colors={EXTRA_GREEN}
          className={dim}
          faded
          icon={size === "sm" ? undefined : "clock"}
          strokeColor="#3DCF63"
          fillColor="#14532D"
        />
      ))}
    </span>
  );
}

type DayMark = "solid" | "added" | "removed";

function dayMarks(originalWeight: number, overrideWeight: number | null): DayMark[] {
  const current = overrideWeight ?? originalWeight;
  const drawnOriginal = shownDiamondCount(originalWeight);
  const drawnCurrent = shownDiamondCount(current);
  if (current === originalWeight) {
    return Array.from({ length: drawnOriginal }, () => "solid");
  }
  const count = Math.max(drawnOriginal, drawnCurrent);
  return Array.from({ length: count }, (_, index) => {
    const step = index + 1;
    if (step <= Math.min(originalWeight, current)) return "solid";
    return current > originalWeight ? "added" : "removed";
  });
}

function levelForWeight(
  levels: CleanerTriadeLevel[],
  weight: number
): { name: string; weight: number; color: string; colorBg: string } | null {
  const match = levels
    .map((level) => parseCleanerTriade(level))
    .find((level) => level?.weight === weight);
  return match ?? null;
}

/** Rombi del task per la giornata. Nel dialog l'eccezione è tratteggiata; sulla card sembra il livello vero. */
export function DayTriadMark({
  original,
  overrideWeight,
  levels,
  trial = false,
  cleanerTemporary = false,
  size = "md",
  unknown = "question",
  appearance = "day",
  className,
}: {
  original?: CleanerTriadeLevel | null;
  overrideWeight: number | null;
  levels: CleanerTriadeLevel[];
  trial?: boolean;
  /** Sul cleaner, il livello aggiunto è un rombo verde. I task non lo usano. */
  cleanerTemporary?: boolean;
  size?: "sm" | "md" | "lg";
  /** "text" resta solo nel dialog, dove si può impostare il livello. Altrove non si disegna nulla. */
  unknown?: "question" | "text";
  appearance?: "day" | "real";
  className?: string;
}) {
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, "");
  if (original === undefined) return null;
  const base = parseCleanerTriade(original);
  const originalWeight = base?.weight ?? 0;
  const currentWeight = overrideWeight ?? originalWeight;
  const added = base ? shownDiamondCount(currentWeight) - shownDiamondCount(originalWeight) : 0;
  if ((trial || cleanerTemporary) && base && added > 0) {
    return (
      <CleanerTriadMark
        triade={original}
        clockLevel={levelForWeight(levels, currentWeight) ?? original}
        extraGreen={added}
        size={size}
        className={className}
      />
    );
  }
  if (appearance === "real") {
    if (currentWeight <= 0) return null;
    const current = levelForWeight(levels, currentWeight) ?? (currentWeight === originalWeight ? base : null);
    const shown = current
      ? { ...current, weight: currentWeight, color_bg: current.colorBg }
      : base
        ? { name: base.name, weight: currentWeight, color: base.color, color_bg: base.colorBg }
        : null;
    if (!shown) return null;
    return <CleanerTriadMark triade={shown} size={size} className={className} />;
  }
  const marks = dayMarks(originalWeight, overrideWeight);
  if (marks.length === 0) {
    if (unknown === "text") {
      return <span className={cn("text-sm text-foreground", className)}>Livello non impostato</span>;
    }
    return null;
  }

  const dim =
    size === "sm" ? "h-[11px] w-[9px]" : size === "lg" ? "h-10 w-8" : "h-3.5 w-[11px]";
  const current = levelForWeight(levels, currentWeight) ?? base;
  const title = overrideWeight != null && current
    ? `${current.name} per questa giornata`
    : base?.name ?? current?.name ?? "";

  return (
    <span
      className={cn(
        "inline-flex items-center shrink-0",
        size === "lg" ? "gap-1" : "gap-px",
        className
      )}
      title={title}
      aria-label={title}
    >
      {marks.map((mark, index) => {
        const source = mark === "added"
          ? levelForWeight(levels, currentWeight) ?? current ?? base
          : base ?? current;
        if (!source) return null;
        return (
          <Diamond
            key={index}
            gradientId={`triad-day-${reactId}-${index}`}
            colors={diamondColors(source)}
            className={dim}
            faded={mark !== "solid"}
            sign={mark === "added" ? "+" : mark === "removed" ? "-" : undefined}
            strokeColor={mark === "added" ? "#3DCF63" : mark === "removed" ? "#FF2B2B" : undefined}
            signColor={mark === "added" ? "#00E03A" : mark === "removed" ? "#FF2B2B" : undefined}
            fillColor={mark === "added" ? "#14532D" : mark === "removed" ? "#7F1D1D" : undefined}
            opacity={mark === "removed" ? 0.55 : undefined}
          />
        );
      })}
    </span>
  );
}
