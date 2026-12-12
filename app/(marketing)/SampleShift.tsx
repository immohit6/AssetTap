"use client";

import { useState } from "react";
import { Arrow, ShiftRibbon } from "./site-ui";
import { Chip, Device, Facts, type Tone } from "./screens";

const scenarios = [
  { id: "hospital", label: "Hospital", item: "Ward phone 12", equipment: "ward phone", facility: "Harbourbank Hospital", holder: "Alex Morgan",
    collected: "7:00 am", due: "3:00 pm", handover: "3:05 pm", returned: "3:12 pm", start: 7 * 60, times: [420, 905, 912] },
  { id: "aged-care", label: "Aged care", item: "Floor radio 03", equipment: "floor radio", facility: "Wattle House", holder: "Sam Taylor",
    collected: "6:30 am", due: "2:30 pm", handover: "2:35 pm", returned: "2:42 pm", start: 6 * 60 + 30, times: [390, 875, 882] },
] as const;

const views = [{ id: "staff", label: "Staff" }, { id: "manager", label: "Manager" }] as const;

type Scenario = (typeof scenarios)[number];
type View = (typeof views)[number]["id"];
type Step = "available" | "collected" | "handover" | "returned";

interface Moment {
  stop: "Collect" | "Handover" | "Return";
  status: string;
  tone: Tone;
  details: [string, string][];
  note: string;
  action: string;
  next: Step;
}

function getMoment(scenario: Scenario, step: Step, view: View): Moment {
  const { equipment, holder, due, collected, returned } = scenario;
  const manager = view === "manager";
  switch (step) {
    case "available":
      return {
        stop: "Collect", status: "Available", tone: "ok",
        details: [["Held by", "No one"], ["Collected at", "—"]],
        note: manager ? `The ${equipment} is ready at the start of the shift. Once someone collects it, their name appears on the live board.` : `${holder} has scanned the label and signed in. The ${equipment} is ready to collect.`,
        action: manager ? "See the collection" : `Collect ${equipment}`, next: "collected",
      };
    case "collected":
      return {
        stop: "Collect", status: manager ? "Checked out" : "Collected", tone: "out",
        details: [["Held by", holder], ["Collected at", collected], ["Due back", due]],
        note: manager ? `The live board shows who has the ${equipment}, when they collected it and when it’s due back.` : `The phone confirms the collection. ${holder} can take the ${equipment} on shift.`,
        action: "See it at handover", next: "handover",
      };
    case "handover":
      return {
        stop: "Handover", status: manager ? "Overdue" : "With you", tone: manager ? "overdue" : "out",
        details: [["Held by", holder], ["Collected at", collected], ["Due back", due]],
        note: manager ? `The ${equipment} is five minutes overdue at handover. The live board shows who to check with.` : `${holder} still has the ${equipment} at handover and can return it on a shared tablet.`,
        action: manager ? "See the return" : `Return ${equipment}`, next: "returned",
      };
    case "returned":
      return {
        stop: "Return", status: manager ? "Available" : "Returned", tone: "ok",
        details: [["Returned at", returned], ["Ready for", "The next shift"]],
        note: manager ? `The ${equipment} is available on the live board again. The return time is recorded in its history.` : `The shared tablet confirms the return. The next shift can collect the ${equipment}.`,
        action: "Try the shift again", next: "available",
      };
  }
}

function Screen({ scenario, step, view }: { scenario: Scenario; step: Step; view: View }) {
  const moment = getMoment(scenario, step, view);
  const kind = view === "manager" ? "board" : step === "returned" ? "tablet" : "phone";
  const title = view === "manager" ? "Manager live board" : step === "returned" ? "Shared tablet" : "Staff phone";
  return (
    <Device kind={kind} title={title} place={scenario.facility}>
      <div className="mock-item"><b>{scenario.item}</b><Chip tone={moment.tone}>{moment.status}</Chip></div>
      <Facts rows={moment.details} />
      <p className="mock-note">{moment.note}</p>
    </Device>
  );
}

/** The hands-on part of the homepage: pick a setting, pick a view and step through a fictional shift. */
export default function SampleShift() {
  const [scenario, setScenario] = useState<Scenario>(scenarios[0]);
  const [view, setView] = useState<View>("staff");
  const [step, setStep] = useState<Step>("available");
  const moment = getMoment(scenario, step, view);
  const stops = [
    { label: "Collect", time: scenario.collected },
    { label: "Handover", time: scenario.handover },
    { label: "Return", time: scenario.returned },
  ];
  const cursor = step === "available" ? scenario.times[0] - 25 : { collected: scenario.times[0], handover: scenario.times[1], returned: scenario.times[2] }[step];

  return (
    <section className="sample" id="shift-example" aria-labelledby="shift-title">
      <div className="wrap">
        <div className="sample-panel">
          <div className="sample-copy">
            <p className="eyebrow eyebrow-light">Hands-on</p>
            <h2 id="shift-title">Try a sample shift.</h2>
            <p className="sample-lead">Follow fictional equipment through a shift. Switch between the staff and manager views at any step.</p>
          </div>

          <div className="sample-controls">
            <fieldset className="segmented">
              <legend>Choose a setting</legend>
              <div>
                {scenarios.map((option) => (
                  <label key={option.id}>
                    <input type="radio" name="sample-shift-setting" value={option.id} checked={scenario.id === option.id}
                      onChange={() => { setScenario(option); setStep("available"); }} />
                    <span>{option.label}<small>{option.item}</small></span>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="segmented">
              <legend>View as</legend>
              <div>
                {views.map((option) => (
                  <label key={option.id}>
                    <input type="radio" name="sample-shift-view" value={option.id} checked={view === option.id} onChange={() => setView(option.id)} />
                    <span>{option.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <ol className="stops" aria-label="Shift timeline">
              {stops.map(({ label, time }) => (
                <li key={label} aria-current={moment.stop === label ? "step" : undefined}>
                  <span className="stop-dot" aria-hidden="true" />
                  <span>{label}</span>
                  <span className="stop-time">{time}</span>
                </li>
              ))}
            </ol>
          </div>

          <div className="sample-stage">
            <ShiftRibbon firstShiftStart={scenario.start} cursor={cursor} cursorLabel={step === "available" ? "Before the shift" : moment.stop === "Collect" ? scenario.collected : moment.stop === "Handover" ? scenario.handover : scenario.returned} labels={false} markers={[{ at: scenario.times[0], label: scenario.collected }, { at: scenario.times[1], label: scenario.handover, tone: "overdue" }, { at: scenario.times[2], label: scenario.returned }]} />
            <div id="shift-preview" className="sample-screen" aria-live="polite" aria-atomic="true">
              <Screen scenario={scenario} step={step} view={view} />
            </div>
            <div className="sample-action">
              <button type="button" className="button button-light" aria-controls="shift-preview" onClick={() => setStep(moment.next)}>
                {moment.action}<Arrow />
              </button>
              <p>Fictional example. No real staff or equipment.</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
