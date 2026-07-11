import fallbackCsv from "./schedule-fallback.csv?raw";

const SHEET_ID = "18rpZwZkUun5J3uTf4zIkZmmnnbzJPGfKDmhzALd-Mpk";
const SHEET_GID = "930928307";
const SHEET_CSV_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${SHEET_GID}`;

const CACHE_TTL_MS = 5 * 60 * 1000;
const PX_PER_HOUR = 56;
export const PX_PER_MIN = PX_PER_HOUR / 60;

export type ScheduleCategory =
    | "ceremony"
    | "food"
    | "workshop"
    | "activity"
    | "hacking"
    | "travel"
    | "logistics"
    | "quiet"
    | "marker";

export interface ScheduleEvent {
    date: string; // YYYY-MM-DD
    dayLabel: string;
    startMin: number; // minutes since that day's midnight
    endMin: number | null; // may exceed 1440 when crossing midnight; null for markers
    title: string;
    category: ScheduleCategory;
}

interface CategoryStyle {
    border: string;
    text: string;
}

// Outpost palette (see index.astro / global.css)
const CATEGORY_STYLES: Record<string, CategoryStyle> = {
    ceremony: { border: "#FE5100", text: "#7A2E00" },
    food: { border: "#FEAB01", text: "#6B4A00" },
    workshop: { border: "#FE8002", text: "#743C00" },
    activity: { border: "#EC6792", text: "#7C2743" },
    hacking: { border: "#FE9802", text: "#704300" },
    travel: { border: "#2FCBA8", text: "#0E5D4C" },
    logistics: { border: "#A99D8A", text: "#5E564A" },
};
const DEFAULT_STYLE: CategoryStyle = CATEGORY_STYLES.logistics;

export interface PositionedEvent {
    title: string;
    timeLabel: string;
    topPx: number;
    heightPx: number;
    leftPct: number;
    widthPct: number;
    border: string;
    text: string;
}

export interface DayMarker {
    topPx: number;
    title: string;
}

export interface QuietDivider {
    title: string;
    timeLabel: string;
}

export interface ScheduleDay {
    date: string;
    weekdayLabel: string; // "TUESDAY, JULY 14"
    dayLabel: string; // "Arrival Day @ Frontier Tower (995 Market St, SF)"
    gridStartMin: number;
    gridEndMin: number;
    heightPx: number;
    hours: { topPx: number; label: string }[];
    events: PositionedEvent[];
    markers: DayMarker[];
    quietBefore: QuietDivider | null;
    quietAfter: QuietDivider | null;
}

function parseCsv(text: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = "";
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (inQuotes) {
            if (c === '"') {
                if (text[i + 1] === '"') {
                    field += '"';
                    i++;
                } else {
                    inQuotes = false;
                }
            } else {
                field += c;
            }
        } else if (c === '"') {
            inQuotes = true;
        } else if (c === ",") {
            row.push(field);
            field = "";
        } else if (c === "\n" || c === "\r") {
            if (c === "\r" && text[i + 1] === "\n") i++;
            row.push(field);
            field = "";
            if (row.some((f) => f !== "")) rows.push(row);
            row = [];
        } else {
            field += c;
        }
    }
    row.push(field);
    if (row.some((f) => f !== "")) rows.push(row);
    return rows;
}

// The sheet keeps its emoji; the site renders plain text
function stripEmoji(value: string): string {
    return value
        .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "")
        .replace(/\s{2,}/g, " ")
        .trim();
}

function parseTime(value: string): number | null {
    const m = value.trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
}

function rowsToEvents(rows: string[][]): ScheduleEvent[] {
    const events: ScheduleEvent[] = [];
    for (const row of rows.slice(1)) {
        const [date, dayLabel, start, end, title, category] = row.map((f) =>
            (f ?? "").trim(),
        );
        const startMin = parseTime(start);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || startMin === null || !title)
            continue;
        let endMin = parseTime(end);
        if (endMin !== null && endMin <= startMin) endMin += 24 * 60;
        events.push({
            date,
            dayLabel,
            startMin,
            endMin,
            title: stripEmoji(title),
            category: (category || "logistics") as ScheduleCategory,
        });
    }
    return events;
}

let cache: { events: ScheduleEvent[]; fetchedAt: number } | null = null;

export async function getScheduleEvents(): Promise<ScheduleEvent[]> {
    if (cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS)
        return cache.events;
    try {
        const res = await fetch(SHEET_CSV_URL, {
            signal: AbortSignal.timeout(8000),
            redirect: "follow",
        });
        if (!res.ok) throw new Error(`Sheet fetch failed: ${res.status}`);
        const events = rowsToEvents(parseCsv(await res.text()));
        if (events.length === 0) throw new Error("Sheet returned no events");
        cache = { events, fetchedAt: Date.now() };
        return events;
    } catch (err) {
        console.error("[schedule] falling back:", err);
        // Serve stale data over the bundled snapshot if we have it
        if (cache) return cache.events;
        return rowsToEvents(parseCsv(fallbackCsv));
    }
}

export function formatTime(min: number): string {
    const h24 = Math.floor(min / 60) % 24;
    const m = min % 60;
    const period = h24 < 12 ? "AM" : "PM";
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return m === 0 ? `${h12} ${period}` : `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

function weekdayLabel(date: string): string {
    return new Date(`${date}T12:00:00Z`)
        .toLocaleDateString("en-US", {
            weekday: "long",
            month: "long",
            day: "numeric",
            timeZone: "UTC",
        })
        .toUpperCase();
}

interface Placed extends ScheduleEvent {
    endMinSafe: number;
    col: number;
    cols: number;
}

// Split overlapping events into side-by-side columns (greedy, per overlap cluster)
function assignColumns(events: ScheduleEvent[]): Placed[] {
    const sorted = [...events].sort(
        (a, b) => a.startMin - b.startMin || b.endMin! - a.endMin!,
    );
    const placed: Placed[] = [];
    let cluster: Placed[] = [];
    let clusterEnd = -1;
    let colEnds: number[] = [];

    const flush = () => {
        for (const e of cluster) e.cols = colEnds.length;
        placed.push(...cluster);
        cluster = [];
        colEnds = [];
    };

    for (const e of sorted) {
        const end = e.endMin ?? e.startMin;
        if (cluster.length > 0 && e.startMin >= clusterEnd) flush();
        let col = colEnds.findIndex((ce) => ce <= e.startMin);
        if (col === -1) {
            col = colEnds.length;
            colEnds.push(end);
        } else {
            colEnds[col] = end;
        }
        cluster.push({ ...e, endMinSafe: end, col, cols: 1 });
        clusterEnd = Math.max(clusterEnd, end);
    }
    flush();
    return placed;
}

export async function getScheduleDays(): Promise<ScheduleDay[]> {
    const events = await getScheduleEvents();
    const byDate = new Map<string, ScheduleEvent[]>();
    for (const e of events) {
        if (!byDate.has(e.date)) byDate.set(e.date, []);
        byDate.get(e.date)!.push(e);
    }

    const days: ScheduleDay[] = [];
    for (const date of [...byDate.keys()].sort()) {
        const all = byDate.get(date)!;
        const quiet = all.filter((e) => e.category === "quiet");
        const markers = all.filter((e) => e.category === "marker");
        const timed = all.filter(
            (e) =>
                e.category !== "quiet" &&
                e.category !== "marker" &&
                e.endMin !== null,
        );
        if (timed.length === 0 && markers.length === 0) continue;

        const mins = [
            ...timed.map((e) => e.startMin),
            ...markers.map((e) => e.startMin),
        ];
        const maxs = [...timed.map((e) => e.endMin!), ...markers.map((e) => e.startMin)];
        const gridStartMin = Math.floor(Math.min(...mins) / 60) * 60;
        const gridEndMin = Math.ceil(Math.max(...maxs) / 60) * 60;

        const hours: { topPx: number; label: string }[] = [];
        for (let m = gridStartMin; m <= gridEndMin; m += 60) {
            hours.push({ topPx: (m - gridStartMin) * PX_PER_MIN, label: formatTime(m) });
        }

        const positioned = assignColumns(timed).map((e) => {
            const widthPct = 100 / e.cols;
            return {
                title: e.title,
                timeLabel: `${formatTime(e.startMin)} – ${formatTime(e.endMinSafe)}`,
                topPx: (e.startMin - gridStartMin) * PX_PER_MIN,
                heightPx: (e.endMinSafe - e.startMin) * PX_PER_MIN,
                leftPct: e.col * widthPct,
                widthPct,
                ...(CATEGORY_STYLES[e.category] ?? DEFAULT_STYLE),
            };
        });

        const quietDividers = quiet.map((q) => ({
            title: q.title,
            timeLabel:
                q.endMin !== null
                    ? `${formatTime(q.startMin)} – ${formatTime(q.endMin)}`
                    : formatTime(q.startMin),
            before: q.startMin < 12 * 60,
        }));

        days.push({
            date,
            weekdayLabel: weekdayLabel(date),
            dayLabel: all[0].dayLabel,
            gridStartMin,
            gridEndMin,
            heightPx: (gridEndMin - gridStartMin) * PX_PER_MIN,
            hours,
            events: positioned,
            markers: markers.map((e) => ({
                topPx: (e.startMin - gridStartMin) * PX_PER_MIN,
                title: e.title,
            })),
            quietBefore: quietDividers.find((q) => q.before) ?? null,
            quietAfter: quietDividers.find((q) => !q.before) ?? null,
        });
    }
    return days;
}
