"use client";

import { useEffect, useRef, useState } from "react";
import { ShiftRibbon } from "./site-ui";
import { BoardOverdue, PhoneCollected, TabletReturned } from "./screens";

const chapters = [
  {
    time: "7:00 am",
    at: 7 * 60,
    label: "Collect",
    title: "Collected at the start of the shift",
    copy: "Alex scans the label on Ward phone 12, signs in with an Employee ID and PIN, and taps Collect. The phone confirms the item and shows when it is due back.",
    screen: <PhoneCollected />,
  },
  {
    time: "3:05 pm",
    at: 15 * 60 + 5,
    label: "Handover",
    title: "Still out at handover",
    copy: "The shift has ended and the phone has not come back. The live board shows it five minutes overdue, who has it and when it was due, so a manager knows exactly who to ask.",
    screen: <BoardOverdue />,
  },
  {
    time: "3:12 pm",
    at: 15 * 60 + 12,
    label: "Return",
    title: "Back on the shelf for the next team",
    copy: "Alex returns it on the shared tablet. AssetTap records the time in the phone’s history and shows it as available for the next shift.",
    screen: <TabletReturned />,
  },
] as const;

const markers = chapters.map((c) => ({ at: c.at, label: c.time, tone: c.label === "Handover" ? ("overdue" as const) : undefined }));

/** The homepage story: scroll through one shift and the sticky panel follows along. Without scripting, every chapter shows its own screen. */
export function HomeStory() {
  const [active, setActive] = useState(0);
  const items = useRef<(HTMLLIElement | null)[]>([]);

  useEffect(() => {
    const seen = new Map<Element, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const index = Number((entry.target as HTMLElement).dataset.index);
          if (entry.isIntersecting) seen.set(entry.target, index); else seen.delete(entry.target);
        }
        if (seen.size) setActive(Math.min(...seen.values()));
      },
      { rootMargin: "-38% 0px -42% 0px" },
    );
    for (const item of items.current) if (item) observer.observe(item);
    return () => observer.disconnect();
  }, []);

  return (
    <section className="story" id="shift-story" aria-labelledby="story-title">
      <div className="wrap">
        <header className="section-head">
          <p className="eyebrow">A fictional hospital shift</p>
          <h2 id="story-title">Follow one phone <em>through a shift.</em></h2>
          <p>Three moments, one ward phone. See what staff see, and what the manager sees, as the shift changes hands.</p>
        </header>
        <div className="story-grid">
          <ol className="story-chapters" aria-label="One shared phone through a shift">
            {chapters.map((chapter, index) => (
              <li key={chapter.time} ref={(node) => { items.current[index] = node; }} data-index={index} className={active === index ? "is-active" : undefined}>
                <p className="story-time"><span>{chapter.label}</span>{chapter.time}</p>
                <h3>{chapter.title}</h3>
                <p>{chapter.copy}</p>
                <div className="story-inline">{chapter.screen}</div>
              </li>
            ))}
          </ol>
          <div className="story-stage" aria-hidden="true">
            <div className="story-sticky">
              <ShiftRibbon markers={markers} labels={false} cursor={chapters[active]!.at} cursorLabel={chapters[active]!.time} />
              <div className="story-screens">
                {chapters.map((chapter, index) => <div key={chapter.time} className={active === index ? "is-active" : undefined}>{chapter.screen}</div>)}
              </div>
              <p className="story-fiction">Fictional example</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
