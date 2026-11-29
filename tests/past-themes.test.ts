import { describe, expect, it } from "vitest";
import { splitCurrentAndPast, themeKey, type SessionThemes, type ThemeLike } from "@/lib/data/past-themes";

let n = 0;
const theme = (sub: string, extra: Partial<ThemeLike> = {}): ThemeLike => ({
  id: `t${++n}`,
  sub_driver_id: sub,
  other_label: null,
  title: `title ${sub}`,
  interpretation: `why ${sub}`,
  evidence: [{ quote: `quote ${sub} ${n}`, utterance_idx: 0 }],
  ...extra,
});
/** Sessions are given oldest first for readability and reversed (newest first) as the app passes them. */
const series = (...raised: string[][]): SessionThemes<ThemeLike>[] =>
  raised
    .map((subs, i) => ({ session_id: `s${i + 1}`, session_date: `2026-03-0${i + 1}`, themes: subs.map((s) => theme(s)) }))
    .reverse();

describe("current and past themes", () => {
  it("has no past themes with fewer than three sessions", () => {
    const r = splitCurrentAndPast(series(["a"], ["b"]));
    expect(r.past).toEqual([]);
    expect(r.current.map((t) => t.sub_driver_id)).toEqual(["b", "a"]);
  });

  it("moves a theme to past after two sessions without it, with count, last date and its most recent quote", () => {
    const sessions = series(["a"], ["a"], ["a"], ["b"], ["b"]);
    const r = splitCurrentAndPast(sessions);
    expect(r.current.map((t) => t.sub_driver_id)).toEqual(["b"]);
    expect(r.past).toHaveLength(1);
    expect(r.past[0]).toMatchObject({ key: "a", session_count: 3, last_raised_date: "2026-03-03", last_raised_session_id: "s3" });
    // the quote shown is from the most recent session it was raised in (s3), not an older one
    const s3 = sessions.find((s) => s.session_id === "s3")!.themes[0];
    expect(r.past[0].theme.id).toBe(s3.id);
  });

  it("keeps a theme current if it was raised in either of the last two sessions", () => {
    const r = splitCurrentAndPast(series(["a"], ["x"], ["x"], ["a"], ["x"]));
    expect(r.current.map((t) => t.sub_driver_id).sort()).toEqual(["a", "x"]);
    expect(r.past).toEqual([]);
  });

  it("counts sessions before and after a gap, and a re-raised theme is current again with no past entry", () => {
    const r = splitCurrentAndPast(series(["a"], ["a"], ["x"], ["x"], ["a"]));
    expect(r.past).toEqual([]);
    expect(r.current.map((t) => t.sub_driver_id)).toEqual(["a", "x"]);
    const gone = splitCurrentAndPast(series(["a"], ["a"], ["x"], ["x"], ["x"]));
    expect(gone.past[0]).toMatchObject({ key: "a", session_count: 2 });
  });

  it("ranks a theme raised in more sessions higher; ties keep the latest session first, then the session before", () => {
    const r = splitCurrentAndPast(series(["z"], ["p", "q"], ["r", "q"]));
    expect(r.current.map((t) => t.sub_driver_id)).toEqual(["q", "r", "p"]); // q came back in two sessions
    expect(r.current.map((t) => t.session_id)).toEqual(["s3", "s3", "s2"]);
    // the latest session's themes stay ahead of the session before, even if an older theme recurs more
    const keep = splitCurrentAndPast(series(["a"], ["a", "b"], ["c"]));
    expect(keep.current.map((t) => t.sub_driver_id)).toEqual(["c", "a", "b"]);
    const tie = splitCurrentAndPast(series(["z"], ["p", "q"], ["r", "s"]));
    expect(tie.current.map((t) => t.sub_driver_id)).toEqual(["r", "s", "p", "q"]);
  });

  it("counts earlier sessions outside the window too, so a theme raised again beats a one-off", () => {
    // a: sessions 1, 3, 5; b: session 4 only (a missed one session and is still current)
    const r = splitCurrentAndPast(series(["a"], ["b"], ["a"], ["x"], ["a", "b"]));
    expect(r.current.map((t) => t.sub_driver_id)[0]).toBe("a");
  });

  it("orders past themes most recently raised first", () => {
    const r = splitCurrentAndPast(series(["a"], ["b"], ["c"], ["d"], ["d"]));
    expect(r.past.map((p) => p.key)).toEqual(["c", "b", "a"]);
  });

  it("treats 'other' themes with the same label as the same theme", () => {
    expect(themeKey({ sub_driver_id: "other", other_label: " Pet care " })).toBe(themeKey({ sub_driver_id: "other", other_label: "pet care" }));
    expect(themeKey({ sub_driver_id: "other", other_label: "a" })).not.toBe(themeKey({ sub_driver_id: "other", other_label: "b" }));
  });

  it("counts a session once even if it names a theme twice, and counts sessions with no themes toward the window", () => {
    const sessions = series(["a"], ["a", "a"], [], []);
    const r = splitCurrentAndPast(sessions);
    expect(r.past[0]).toMatchObject({ key: "a", session_count: 2 });
  });
});

describe("crisis-flag priority in current themes", () => {
  const th = (sd: string): ThemeLike => ({ id: sd, sub_driver_id: sd, other_label: null, title: sd, interpretation: "", evidence: [] });
  it("a theme tied to a flag raised in that session ranks first, ahead of a more recurrent theme", () => {
    const sessions: SessionThemes<ThemeLike>[] = [
      { session_id: "s3", session_date: "2026-03-01", themes: [th("self_doubt"), th("living_conditions")], priority_sub_drivers: ["living_conditions"] },
      { session_id: "s2", session_date: "2026-02-01", themes: [th("self_doubt")] },
      { session_id: "s1", session_date: "2026-01-01", themes: [th("self_doubt")] },
    ];
    expect(splitCurrentAndPast(sessions).current.map((t) => t.sub_driver_id)).toEqual(["living_conditions", "self_doubt"]);
  });
  it("without a flag the recurrent theme still leads", () => {
    const sessions: SessionThemes<ThemeLike>[] = [
      { session_id: "s3", session_date: "2026-03-01", themes: [th("living_conditions"), th("self_doubt")] },
      { session_id: "s2", session_date: "2026-02-01", themes: [th("self_doubt")] },
    ];
    expect(splitCurrentAndPast(sessions).current.map((t) => t.sub_driver_id)).toEqual(["self_doubt", "living_conditions"]);
  });
});
