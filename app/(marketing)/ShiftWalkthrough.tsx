"use client";

import { useEffect, useRef, useState } from "react";

const scenarios = [
  {
    id: "hospital",
    label: "Hospital",
    item: "Ward phone 12",
    equipment: "ward phone",
    facility: "Harbourbank Hospital",
    holder: "Alex Morgan",
    collected: "7:00 am",
    due: "3:00 pm",
    handover: "3:05 pm",
    returned: "3:12 pm",
  },
  {
    id: "aged-care",
    label: "Aged care",
    item: "Floor radio 03",
    equipment: "floor radio",
    facility: "Wattle House",
    holder: "Sam Taylor",
    collected: "6:30 am",
    due: "2:30 pm",
    handover: "2:35 pm",
    returned: "2:42 pm",
  },
] as const;

const views = [
  { id: "staff", label: "Staff" },
  { id: "manager", label: "Manager" },
] as const;

type Scenario = (typeof scenarios)[number];
type View = (typeof views)[number]["id"];
type Step = "available" | "collected" | "handover" | "returned";

type Moment = {
  stop: "Collect" | "Handover" | "Return";
  status: string;
  tone?: "out" | "overdue";
  details: [label: string, value: string][];
  note: string;
  action: string;
  next: Step;
};

function getMoment(scenario: Scenario, step: Step, view: View): Moment {
  const { equipment, holder, due, collected, returned } = scenario;
  const manager = view === "manager";

  switch (step) {
    case "available":
      return {
        stop: "Collect",
        status: "Available",
        details: [["Held by", "No one"], ["Collected at", "—"]],
        note: manager
          ? `The ${equipment} is ready at the start of the shift. Once someone collects it, their name appears on the live board.`
          : `${holder} has scanned the label and signed in. The ${equipment} is ready to collect.`,
        action: manager ? "See the collection" : `Collect ${equipment}`,
        next: "collected",
      };
    case "collected":
      return {
        stop: "Collect",
        status: manager ? "Checked out" : "Collected",
        tone: "out",
        details: [["Held by", holder], ["Collected at", collected], ["Due back", due]],
        note: manager
          ? `The live board shows who has the ${equipment}, when they collected it and when it’s due back.`
          : `The phone confirms the collection. ${holder} can take the ${equipment} on shift.`,
        action: "See it at handover",
        next: "handover",
      };
    case "handover":
      return {
        stop: "Handover",
        status: manager ? "Overdue" : "With you",
        tone: manager ? "overdue" : "out",
        details: [["Held by", holder], ["Collected at", collected], ["Due back", due]],
        note: manager
          ? `The ${equipment} is five minutes overdue at handover. The live board shows who to check with.`
          : `${holder} still has the ${equipment} at handover and can return it on a shared tablet.`,
        action: manager ? "See the return" : `Return ${equipment}`,
        next: "returned",
      };
    case "returned":
      return {
        stop: "Return",
        status: manager ? "Available" : "Returned",
        details: [["Returned at", returned], ["Ready for", "The next shift"]],
        note: manager
          ? `The ${equipment} is available on the live board again. The return time is recorded in its history.`
          : `The shared tablet confirms the return. The next shift can collect the ${equipment}.`,
        action: "Try the shift again",
        next: "available",
      };
  }
}

function ShiftScreen({ scenario, step, view }: { scenario: Scenario; step: Step; view: View }) {
  const moment = getMoment(scenario, step, view);
  const screen = view === "manager" ? "Manager live board" : step === "returned" ? "Shared tablet" : "Staff phone";

  return (
    <>
      <header className="shift-preview-heading">
        <p>{screen}</p>
        <p>{scenario.facility}</p>
      </header>
      <div className="shift-item">
        <div className="shift-item-heading">
          <p className="shift-item-name">{scenario.item}</p>
          <span className={moment.tone ? `shift-status shift-status-${moment.tone}` : "shift-status"}>{moment.status}</span>
        </div>
        <dl>
          {moment.details.map(([label, value]) => (
            <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
          ))}
        </dl>
      </div>
      <p className="shift-note">{moment.note}</p>
    </>
  );
}

const storyChapters = [
  { step: "collected", view: "staff", time: "collected", title: "Collect at the start of shift", copy: "Scan the label on a shared phone, sign in and collect it. Staff see when it’s due back." },
  { step: "handover", view: "manager", time: "handover", title: "See what’s still out", copy: "At handover, the live board shows which item is overdue, who has it and when it was due." },
  { step: "returned", view: "staff", time: "returned", title: "Return it for the next team", copy: "Staff can return the phone on a shared tablet. Asset Tap records the return time and makes the item available again." },
] as const;

export function ShiftStory() {
  const [active, setActive] = useState(0);
  const chapters = useRef<HTMLOListElement>(null);
  const scenario = scenarios[0];
  const scene = storyChapters[active] ?? storyChapters[0];

  useEffect(() => {
    const list = chapters.current;
    const layout = list?.parentElement;
    if (!list || !layout) return;
    layout.dataset.scrollStory = "ready";
    const wide = window.matchMedia("(min-width: 850px) and (min-height: 640px)");
    let frame: number | null = null;

    const sync = () => {
      frame = null;
      if (!wide.matches) return;
      const line = window.innerHeight * .56;
      let next = 0;
      for (const [index, chapter] of Array.from(list.children).entries()) {
        if (chapter.getBoundingClientRect().top > line) break;
        next = index;
      }
      setActive(next);
    };
    const schedule = () => {
      if (frame === null) frame = window.requestAnimationFrame(sync);
    };

    schedule();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame !== null) window.cancelAnimationFrame(frame);
      delete layout.dataset.scrollStory;
    };
  }, []);

  return (
    <section className="shift-film" id="shift-story" aria-labelledby="shift-film-title">
      <div className="wrap">
        <header className="shift-film-intro">
          <h2 id="shift-film-title">One phone, from collect to return.</h2>
          <p className="section-intro">Follow a shared ward phone through a fictional hospital shift. See what staff and managers see along the way.</p>
        </header>
        <div className="shift-film-layout">
          <ol ref={chapters} className="shift-film-chapters" aria-label="A shared phone’s shift" role="list">
            {storyChapters.map(chapter => (
              <li key={chapter.step}>
                <p className="shift-film-time">{scenario[chapter.time]}</p>
                <h3>{chapter.title}</h3>
                <p>{chapter.copy}</p>
                <div className="shift-film-inline">
                  <div className="shift-preview">
                    <ShiftScreen scenario={scenario} step={chapter.step} view={chapter.view} />
                  </div>
                </div>
              </li>
            ))}
          </ol>
          <div className="shift-film-sticky" aria-hidden="true">
            <p className="shift-film-caption">Example screens from the shift</p>
            <div className="shift-preview shift-film-screen" key={scene.step}>
              <ShiftScreen scenario={scenario} step={scene.step} view={scene.view} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function ShiftWalkthrough() {
  const [scenario, setScenario] = useState<Scenario>(scenarios[0]);
  const [view, setView] = useState<View>("staff");
  const [step, setStep] = useState<Step>("available");

  const moment = getMoment(scenario, step, view);
  const stops = [
    { label: "Collect", time: scenario.collected },
    { label: "Handover", time: scenario.handover },
    { label: "Return", time: scenario.returned },
  ];

  return (
    <section className="wrap shift-example" id="shift-example" aria-labelledby="shift-title">
      <div className="shift-story">
        <h2 id="shift-title">Try a sample shift.</h2>
        <p className="section-intro">Follow fictional equipment through a shift. Switch between staff and manager views at any step.</p>
        <fieldset className="shift-scenarios">
          <legend>Choose a setting</legend>
          <div className="shift-choice-grid">
            {scenarios.map((option) => (
              <label className="shift-choice" key={option.id}>
                <input
                  type="radio"
                  name="sample-shift-setting"
                  value={option.id}
                  checked={scenario.id === option.id}
                  onChange={() => {
                    setScenario(option);
                    setStep("available");
                  }}
                />
                <span className="shift-choice-copy"><strong>{option.label}</strong><small>{option.item}</small></span>
              </label>
            ))}
          </div>
        </fieldset>
        <ol className="shift-controls" role="list" aria-label="Shift timeline">
          {stops.map(({ label, time }) => (
            <li key={label} aria-current={moment.stop === label ? "step" : undefined}>
              <span aria-hidden="true" className="shift-stop-dot" />
              <span>{label}</span>
              <span className="shift-stop-time">{time}</span>
            </li>
          ))}
        </ol>
      </div>

      <div className="shift-stage">
        <div className="shift-preview">
          <fieldset className="shift-view">
            <legend>View as</legend>
            <div className="shift-choice-grid">
              {views.map((option) => (
                <label className="shift-choice" key={option.id}>
                  <input
                    type="radio"
                    name="sample-shift-view"
                    value={option.id}
                    checked={view === option.id}
                    onChange={() => setView(option.id)}
                  />
                  <span className="shift-choice-copy"><strong>{option.label}</strong></span>
                </label>
              ))}
            </div>
          </fieldset>
          <div id="shift-preview" aria-live="polite" aria-atomic="true">
            <ShiftScreen scenario={scenario} step={step} view={view} />
          </div>
          <div className="shift-action">
            <button type="button" className="button" aria-controls="shift-preview" onClick={() => setStep(moment.next)}>
              {moment.action}<span className="shift-action-arrow" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
